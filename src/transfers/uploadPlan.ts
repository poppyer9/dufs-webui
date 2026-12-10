import {
  DufsApiError,
  DufsClient,
  isDirEntry,
  joinDirAndName,
  normalizeDirPath,
  type DirectoryData,
  type Entry,
} from "../api/dufsClient";
import type { ConflictAction, ConflictDecision, ConflictPrompt } from "../operations/ConflictResolver";
import { canOverwriteTarget, ensureAuthForWrite, resolveKeepBothName } from "../operations/fileOps";

export interface UploadFileInput {
  file: File;
  relativePath: string;
}

export interface PreparedUploadPlan {
  files: Array<{ file: File; relativePath: string }>;
  emptyDirs: string[];
  skippedCount: number;
}

function splitTopSegment(relPath: string): { clean: string; top: string; rest: string } {
  const clean = relPath.replace(/^\/+/, "");
  const slash = clean.indexOf("/");
  if (slash === -1) return { clean, top: clean, rest: "" };
  return { clean, top: clean.slice(0, slash), rest: clean.slice(slash) };
}

function remapTopItems<T extends { relativePath?: string }>(
  items: readonly string[],
  decisionByTop: ReadonlyMap<string, { action: ConflictAction; targetTopName: string }>,
): string[];
function remapTopItems(
  items: readonly UploadFileInput[],
  decisionByTop: ReadonlyMap<string, { action: ConflictAction; targetTopName: string }>,
): Array<{ file: File; relativePath: string }>;
function remapTopItems(
  items: readonly (string | UploadFileInput)[],
  decisionByTop: ReadonlyMap<string, { action: ConflictAction; targetTopName: string }>,
): Array<string | { file: File; relativePath: string }> {
  const out: Array<string | { file: File; relativePath: string }> = [];
  for (const item of items) {
    const rawRel = typeof item === "string" ? item : item.relativePath;
    const { clean, top, rest } = splitTopSegment(rawRel);
    const resolved = decisionByTop.get(top);
    if (resolved?.action === "skip") continue;
    const nextRel = resolved ? `${resolved.targetTopName}${rest}` : clean;
    out.push(typeof item === "string" ? nextRel : { file: item.file, relativePath: nextRel });
  }
  return out;
}

export async function prepareUploadPlan(opts: {
  client: DufsClient;
  destDir: string;
  files: readonly UploadFileInput[];
  emptyDirs?: readonly string[];
  authFallback?: Pick<DirectoryData, "auth" | "user">;
  resolveConflict: (prompt: ConflictPrompt) => Promise<ConflictDecision>;
}): Promise<PreparedUploadPlan> {
  const destDir = normalizeDirPath(opts.destDir);
  let destListing: DirectoryData | null = null;
  try {
    destListing = await opts.client.listDirectory(destDir);
  } catch (err) {
    if (!(err instanceof DufsApiError && err.status === 404)) {
      throw err;
    }
  }

  if (destListing) {
    if (!destListing.allow_upload) {
      throw new DufsApiError(403, "upload-disabled", "Uploads are disabled for this directory.");
    }
    await ensureAuthForWrite(opts.client, destListing);
  } else if (opts.authFallback) {
    await ensureAuthForWrite(opts.client, {
      href: destDir,
      auth: opts.authFallback.auth,
      user: opts.authFallback.user,
    });
  }

  const existingByName = new Map<string, Entry>();
  const existingNames = new Set<string>();
  for (const item of destListing?.paths ?? []) {
    existingByName.set(item.name, item);
    existingNames.add(item.name);
  }

  const topNamesOrder: string[] = [];
  const topIsDir = new Map<string, boolean>();
  const registerTop = (relPath: string, forceDir: boolean) => {
    const { top, rest } = splitTopSegment(relPath);
    if (!top) return;
    const isDir = forceDir || rest.length > 0;
    if (!topIsDir.has(top)) {
      topNamesOrder.push(top);
      topIsDir.set(top, isDir);
    } else if (isDir) {
      topIsDir.set(top, true);
    }
  };

  for (const f of opts.files) registerTop(f.relativePath, false);
  for (const d of opts.emptyDirs ?? []) registerTop(d, true);

  const conflictingTops = topNamesOrder.filter((name) => existingNames.has(name));
  const decisionByTop = new Map<string, { action: ConflictAction; targetTopName: string }>();
  let applyAllAction: ConflictAction | null = null;
  let skippedCount = 0;

  for (let i = 0; i < conflictingTops.length; i++) {
    const topName = conflictingTops[i];
    const existingTarget = existingByName.get(topName);
    const canOverwrite = canOverwriteTarget(Boolean(destListing?.allow_delete), existingTarget);
    const isTopDir = Boolean(topIsDir.get(topName));

    let action: ConflictAction;
    if (applyAllAction && !(applyAllAction === "overwrite" && !canOverwrite)) {
      action = applyAllAction;
    } else {
      const decision = await opts.resolveConflict({
        sourceName: topName,
        destDir,
        canOverwrite,
        remainingCount: conflictingTops.length - i,
      });
      action = decision.action;
      if (decision.applyToAll) {
        applyAllAction = decision.action;
      }
    }

    if (action === "skip") {
      decisionByTop.set(topName, { action: "skip", targetTopName: topName });
      skippedCount++;
      continue;
    }

    if (action === "keep-both") {
      const nextName = resolveKeepBothName(topName, existingNames, isTopDir);
      existingNames.add(nextName);
      decisionByTop.set(topName, { action: "keep-both", targetTopName: nextName });
      continue;
    }

    if (!canOverwrite) {
      throw new DufsApiError(403, "delete-disabled", "Cannot overwrite read-only destination entry.");
    }
    // Delete existing target upfront so a failed/paused PUT never leaves stale old bytes for HEAD+PATCH resume
    if (existingTarget) {
      await opts.client.deleteEntry(joinDirAndName(destDir, topName), isDirEntry(existingTarget));
    }
    decisionByTop.set(topName, { action: "overwrite", targetTopName: topName });
  }

  return {
    files: remapTopItems(opts.files, decisionByTop),
    emptyDirs: remapTopItems(opts.emptyDirs ?? [], decisionByTop),
    skippedCount,
  };
}
