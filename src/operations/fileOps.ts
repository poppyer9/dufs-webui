import {
  DufsApiError,
  DufsClient,
  getParentDirHref,
  isDirEntry,
  joinDirAndName,
  normalizeDirPath,
  splitParentAndName,
  type DirectoryData,
  type Entry,
} from "../api/dufsClient";
import type { WorkbenchStore } from "../state/workbenchStore";
import type { ConflictAction, ConflictDecision, ConflictPrompt } from "./ConflictResolver";

const MULTI_PART_TAR_RE = /^(.+)(\.tar\.(?:gz|bz2|xz|zst|lz4|br|z))$/i;

export function splitStemAndExt(name: string, isDir = false): { stem: string; ext: string } {
  if (isDir) {
    return { stem: name, ext: "" };
  }
  const tarMatch = MULTI_PART_TAR_RE.exec(name);
  if (tarMatch && tarMatch[1] && !tarMatch[1].startsWith(".")) {
    return { stem: tarMatch[1], ext: tarMatch[2] };
  }
  const tarDotMatch = /^(\.[^.]+)(\.tar\.(?:gz|bz2|xz|zst|lz4|br|z))$/i.exec(name);
  if (tarDotMatch) {
    return { stem: tarDotMatch[1], ext: tarDotMatch[2] };
  }
  const lastDot = name.lastIndexOf(".");
  if (lastDot <= 0) {
    return { stem: name, ext: "" };
  }
  return { stem: name.slice(0, lastDot), ext: name.slice(lastDot) };
}

export function resolveKeepBothName(name: string, existingNames: ReadonlySet<string>, isDir = false): string {
  if (!existingNames.has(name)) return name;
  const { stem, ext } = splitStemAndExt(name, isDir);
  let counter = 1;
  while (counter < 100_000) {
    const candidate = `${stem} (${counter})${ext}`;
    if (!existingNames.has(candidate)) return candidate;
    counter++;
  }
  return `${stem} (${Date.now()})${ext}`;
}

export function getRenameSelectionRange(name: string, isDir: boolean): [number, number] {
  if (isDir) return [0, name.length];
  const { stem } = splitStemAndExt(name, false);
  return [0, stem.length];
}

export function isSelfOrDescendantTarget(rawSrcPath: string, rawDestDirPath: string): boolean {
  const srcPath = normalizeDirPath(rawSrcPath);
  const destDir = normalizeDirPath(rawDestDirPath);
  if (srcPath === "/") return true;
  return destDir === srcPath || destDir.startsWith(`${srcPath}/`);
}

export function formatDeniedReason(
  entry: Pick<Entry, "allow_upload" | "allow_delete" | "readonly_descendant">,
  action: "move" | "delete" | "edit",
): string {
  if (entry.readonly_descendant) {
    return "the directory contains read-only entries";
  }
  if (action === "edit") {
    return "the file is read-only";
  }
  return "the entry is read-only";
}

export function canMoveEntry(entry: Pick<Entry, "allow_upload" | "allow_delete" | "readonly_descendant">): boolean {
  return entry.allow_upload && entry.allow_delete && !entry.readonly_descendant;
}

export function canDeleteEntry(entry: Pick<Entry, "allow_delete" | "readonly_descendant">): boolean {
  return entry.allow_delete && !entry.readonly_descendant;
}

export function canOverwriteTarget(destAllowDelete: boolean, existingTarget?: Entry): boolean {
  return (
    destAllowDelete &&
    (existingTarget ? existingTarget.allow_delete && !existingTarget.readonly_descendant : true)
  );
}

async function prepareOverwriteDestination(
  client: DufsClient,
  destPath: string,
  existingTarget: Entry | undefined,
  isSourceDir: boolean,
  forceReplaceDir = false,
): Promise<void> {
  if (!existingTarget) return;
  const existingIsDir = isDirEntry(existingTarget);
  if (existingIsDir && (forceReplaceDir || !isSourceDir)) {
    await client.deleteEntry(destPath, true);
  } else if (!existingIsDir && isSourceDir) {
    await client.deleteEntry(destPath, false);
  }
}

export async function ensureAuthForWrite(
  client: DufsClient,
  dir: Pick<DirectoryData, "href" | "auth" | "user">,
): Promise<void> {
  if (dir.auth && !dir.user) {
    await client.checkAuth(false, dir.href);
  }
}

export async function refreshDirectoryOrSearch(store: WorkbenchStore, focusName?: string): Promise<void> {
  const cur = store.getState();
  if (cur.searchResults !== null && cur.searchQuery) {
    store.refreshExpandedTree();
    const refreshedSearch = await store.client.searchDirectory(cur.directory.href, cur.searchQuery);
    store.setSearchState(cur.searchQuery, refreshedSearch.paths);
  } else {
    store.refreshExpandedTree({ skipDir: cur.directory.href });
    await store.navigateTo(cur.directory.href, { pushHistory: false, focusName });
  }
}

export async function copyDirectoryRecursive(
  client: DufsClient,
  srcRoot: string,
  destRoot: string,
  overwrite: boolean,
): Promise<void> {
  const queue: Array<{ srcDir: string; destDir: string }> = [{ srcDir: srcRoot, destDir: destRoot }];

  while (queue.length > 0) {
    const current = queue.shift()!;
    try {
      await client.createDirectory(current.destDir);
    } catch (err) {
      if (!(overwrite && err instanceof DufsApiError && err.code === "already-exists")) {
        throw err;
      }
    }

    const listing = await client.listDirectory(current.srcDir);
    for (const child of listing.paths) {
      const childSrc = joinDirAndName(current.srcDir, child.name);
      const childDest = joinDirAndName(current.destDir, child.name);
      if (isDirEntry(child)) {
        queue.push({ srcDir: childSrc, destDir: childDest });
      } else {
        await client.copyFile(childSrc, childDest, overwrite);
      }
    }
  }
}

export interface BatchPasteOptions {
  client: DufsClient;
  mode: "copy" | "cut";
  sourceDir: string;
  entries: readonly Entry[];
  destDir: string;
  resolveConflict: (prompt: ConflictPrompt) => Promise<ConflictDecision>;
}

export interface BatchPasteSummary {
  completed: number;
  skipped: number;
}

export async function executeBatchPaste(opts: BatchPasteOptions): Promise<BatchPasteSummary> {
  const destDir = normalizeDirPath(opts.destDir);

  for (const entry of opts.entries) {
    const srcPath = joinDirAndName(opts.sourceDir, entry.name);
    if (isDirEntry(entry) && isSelfOrDescendantTarget(srcPath, destDir)) {
      throw new Error(`Cannot ${opts.mode} "${entry.name}" into itself or a subfolder.`);
    }
  }

  const destListing = await opts.client.listDirectory(destDir);
  if (!destListing.allow_upload) {
    throw new DufsApiError(403, "upload-disabled", "Uploads are disabled for the destination directory.");
  }

  await ensureAuthForWrite(opts.client, destListing);

  const existingByName = new Map<string, Entry>();
  const existingNames = new Set<string>();
  for (const item of destListing.paths) {
    existingByName.set(item.name, item);
    existingNames.add(item.name);
  }

  let applyAllAction: ConflictAction | null = null;
  let completed = 0;
  let skipped = 0;

  for (let i = 0; i < opts.entries.length; i++) {
    const entry = opts.entries[i];
    const srcPath = joinDirAndName(opts.sourceDir, entry.name);
    const { name: baseName } = splitParentAndName(srcPath);
    const isDir = isDirEntry(entry);

    if (opts.mode === "cut" && getParentDirHref(srcPath) === destDir) {
      skipped++;
      continue;
    }

    let targetName = baseName;
    let overwrite = false;

    if (existingNames.has(targetName)) {
      const existingTarget = existingByName.get(targetName);
      const canOverwrite = canOverwriteTarget(destListing.allow_delete, existingTarget);

      let action: ConflictAction;
      if (applyAllAction) {
        if (applyAllAction === "overwrite" && !canOverwrite) {
          const decision = await opts.resolveConflict({
            sourceName: targetName,
            destDir,
            canOverwrite,
            remainingCount: Math.max(
              1,
              opts.entries.slice(i).filter((e) => existingNames.has(splitParentAndName(e.name).name)).length,
            ),
          });
          action = decision.action;
          if (decision.applyToAll) applyAllAction = decision.action;
        } else {
          action = applyAllAction;
        }
      } else {
        const remainingConflicts = opts.entries
          .slice(i)
          .filter((e) => existingNames.has(splitParentAndName(e.name).name)).length;
        const decision = await opts.resolveConflict({
          sourceName: targetName,
          destDir,
          canOverwrite,
          remainingCount: Math.max(1, remainingConflicts),
        });
        action = decision.action;
        if (decision.applyToAll) {
          applyAllAction = decision.action;
        }
      }

      if (action === "skip") {
        skipped++;
        continue;
      }
      if (action === "keep-both") {
        targetName = resolveKeepBothName(targetName, existingNames, isDir);
      } else if (action === "overwrite") {
        if (!canOverwrite) {
          throw new DufsApiError(403, "delete-disabled", "Cannot overwrite read-only destination entry.");
        }
        overwrite = true;
      }
    }

    const destPath = joinDirAndName(destDir, targetName);
    const existingDest = existingByName.get(targetName);

    if (opts.mode === "cut") {
      if (overwrite) {
        await prepareOverwriteDestination(opts.client, destPath, existingDest, isDir, true);
      }
      await opts.client.moveEntry(srcPath, destPath, overwrite, isDir);
    } else if (isDir) {
      if (overwrite) {
        await prepareOverwriteDestination(opts.client, destPath, existingDest, true, true);
      }
      await copyDirectoryRecursive(opts.client, srcPath, destPath, overwrite);
    } else {
      if (overwrite) {
        await prepareOverwriteDestination(opts.client, destPath, existingDest, false, false);
      }
      await opts.client.copyFile(srcPath, destPath, overwrite);
    }

    existingNames.add(targetName);
    completed++;
  }

  return { completed, skipped };
}

export async function executeRenameEntry(opts: {
  client: DufsClient;
  directory: DirectoryData;
  entry: Entry;
  nextName: string;
  resolveConflict: (prompt: ConflictPrompt) => Promise<ConflictDecision>;
}): Promise<string | null> {
  const { client, directory, entry, nextName, resolveConflict } = opts;
  const srcPath = joinDirAndName(directory.href, entry.name);
  const { parentHref, name: oldBase } = splitParentAndName(srcPath);
  if (!nextName || nextName === oldBase) return null;

  const isDir = isDirEntry(entry);
  const destPath = joinDirAndName(parentHref, nextName);

  await ensureAuthForWrite(client, { href: parentHref, auth: directory.auth, user: directory.user });

  try {
    await client.moveEntry(srcPath, destPath, false, isDir);
    return nextName;
  } catch (err) {
    const isExists =
      err instanceof DufsApiError &&
      (err.code === "destination-exists" || err.code === "already-exists" || err.status === 412);
    if (!isExists) throw err;

    const parentListing = await client.listDirectory(parentHref);
    const existingNames = new Set(parentListing.paths.map((item) => item.name));
    const existingTarget = parentListing.paths.find((item) => item.name === nextName);
    const canOverwrite = canOverwriteTarget(parentListing.allow_delete, existingTarget);

    const decision = await resolveConflict({
      sourceName: nextName,
      destDir: parentHref,
      canOverwrite,
      remainingCount: 1,
    });

    if (decision.action === "skip") return null;
    if (decision.action === "keep-both") {
      const finalName = resolveKeepBothName(nextName, existingNames, isDir);
      await client.moveEntry(srcPath, joinDirAndName(parentHref, finalName), false, isDir);
      return finalName;
    }

    if (!canOverwrite) {
      throw new DufsApiError(403, "delete-disabled", "Cannot overwrite read-only destination entry.");
    }
    await prepareOverwriteDestination(client, destPath, existingTarget, isDir, true);
    await client.moveEntry(srcPath, destPath, true, isDir);
    return nextName;
  }
}

export async function executeDeleteEntries(
  client: DufsClient,
  directory: DirectoryData,
  entries: readonly Entry[],
): Promise<void> {
  await ensureAuthForWrite(client, directory);
  for (const entry of entries) {
    const entryPath = joinDirAndName(directory.href, entry.name);
    await client.deleteEntry(entryPath, isDirEntry(entry));
  }
}
