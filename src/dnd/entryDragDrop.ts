import type React from "react";
import {
  DufsClient,
  isDirEntry,
  joinDirAndName,
  normalizeDirPath,
  normalizeEntry,
  splitParentAndName,
  type DirectoryData,
  type Entry,
  type PathType,
} from "../api/dufsClient";
import { buildSignedEntryUrl } from "../auth/tokenLinks";
import type { ConflictDecision, ConflictPrompt } from "../operations/ConflictResolver";
import { canMoveEntry, executeBatchPaste, formatDeniedReason } from "../operations/fileOps";
import type { TokenCache } from "./tokenCache";

export const DUFS_DRAG_MIME = "application/x-dufs-entries";

export interface DragEntryRef {
  name: string;
  path_type: PathType;
}

export interface DragEntriesPayload {
  sourceDir: string;
  entries: DragEntryRef[];
}

export interface DragOutPayloads {
  internalJson: string;
  uriList: string;
  mozUrl: string | null;
  downloadUrl: string | null;
}

export interface DropIntentPreview {
  kind: "internal-move" | "internal-copy" | "external-upload";
  destDir: string;
}

const MIME_BY_EXT: Record<string, string> = {
  txt: "text/plain",
  log: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  jsonl: "application/x-ndjson",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "application/javascript",
  ts: "text/plain",
  tsx: "text/plain",
  py: "text/x-python",
  rs: "text/plain",
  yaml: "text/yaml",
  yml: "text/yaml",
  toml: "text/plain",
  xml: "application/xml",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  zip: "application/zip",
};

export function guessDownloadMime(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "application/octet-stream";
  const ext = name.slice(dot + 1).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

export function buildEntryDownloadUrl(opts: {
  client: DufsClient;
  origin: string;
  dirHref: string;
  entry: Pick<Entry, "path_type" | "name">;
  allowArchive: boolean;
  tokenCache?: TokenCache | null;
}): string | null {
  const isDir = isDirEntry(opts.entry);
  if (isDir && !opts.allowArchive) return null;

  const entryPath = joinDirAndName(opts.dirHref, opts.entry.name);
  const cachedToken = opts.tokenCache?.getCachedToken(entryPath, isDir) ?? null;
  if (cachedToken) {
    return buildSignedEntryUrl(opts.client, opts.dirHref, opts.entry, cachedToken, opts.origin);
  }
  const relUrl = opts.client.entryUrl(opts.dirHref, opts.entry.name, isDir);
  return `${opts.origin}${relUrl}${isDir ? "?zip" : ""}`;
}

function resolveDownloadFileName(entry: Pick<Entry, "path_type" | "name">): { baseName: string; fileName: string } {
  const isDir = isDirEntry(entry);
  const baseName = splitParentAndName(entry.name).name || entry.name;
  return { baseName, fileName: isDir ? `${baseName}.zip` : baseName };
}

export function buildDragOutData(opts: {
  client: DufsClient;
  origin: string;
  dirHref: string;
  entries: readonly Entry[];
  allowArchive: boolean;
  tokenCache?: TokenCache | null;
}): DragOutPayloads {
  const dirHref = normalizeDirPath(opts.dirHref);
  const payload: DragEntriesPayload = {
    sourceDir: dirHref,
    entries: opts.entries.map((e) => ({ name: e.name, path_type: e.path_type })),
  };
  const internalJson = JSON.stringify(payload);

  const urls: string[] = [];
  const mozPairs: string[] = [];
  for (const entry of opts.entries) {
    const url = buildEntryDownloadUrl({
      client: opts.client,
      origin: opts.origin,
      dirHref,
      entry,
      allowArchive: opts.allowArchive,
      tokenCache: opts.tokenCache,
    });
    if (!url) continue;
    urls.push(url);
    const { fileName } = resolveDownloadFileName(entry);
    mozPairs.push(`${url}\n${fileName.replace(/[\r\n]/g, "_")}`);
  }

  let downloadUrl: string | null = null;
  if (opts.entries.length === 1 && urls.length === 1) {
    const single = opts.entries[0];
    const { baseName, fileName } = resolveDownloadFileName(single);
    // Chromium splits DownloadURL on the first two ':' delimiters (<mime>:<filename>:<url>)
    const safeName = fileName.replace(/:/g, "_");
    const mime = isDirEntry(single) ? "application/zip" : guessDownloadMime(baseName);
    downloadUrl = `${mime}:${safeName}:${urls[0]}`;
  }

  return {
    internalJson,
    // RFC 2483 terminates every URI line with CRLF (Firefox/Dolphin drops the final entry without trailing CRLF)
    uriList: urls.length > 0 ? `${urls.join("\r\n")}\r\n` : "",
    // Firefox/GTK only exposes external URL drops (e.g. to KDE Dolphin) when text/x-moz-url + text/plain are set
    mozUrl: mozPairs.length > 0 ? mozPairs.join("\n") : null,
    downloadUrl,
  };
}

export function applyEntryDragStart(
  e: React.DragEvent,
  opts: {
    client: DufsClient;
    dirHref: string;
    entries: readonly Entry[];
    allowArchive: boolean;
    tokenCache?: TokenCache | null;
  },
): void {
  if (!e.dataTransfer || opts.entries.length === 0) return;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const data = buildDragOutData({
    client: opts.client,
    origin,
    dirHref: opts.dirHref,
    entries: opts.entries,
    allowArchive: opts.allowArchive,
    tokenCache: opts.tokenCache,
  });

  e.dataTransfer.effectAllowed = "copyMove";
  // Register URL MIME types before custom application/x-dufs-entries: on Firefox Wayland + KDE Dolphin,
  // setting custom clipdata before text/x-moz-url collapses multi-file drops to only the first file.
  if (data.mozUrl) {
    e.dataTransfer.setData("text/x-moz-url", data.mozUrl);
  }
  if (data.uriList) {
    e.dataTransfer.setData("text/uri-list", data.uriList);
    e.dataTransfer.setData("text/plain", data.uriList.trimEnd().replace(/\r\n/g, "\n"));
  }
  if (data.downloadUrl) {
    e.dataTransfer.setData("DownloadURL", data.downloadUrl);
  }
  e.dataTransfer.setData(DUFS_DRAG_MIME, data.internalJson);
}

export function hasInternalDragType(dataTransfer: Pick<DataTransfer, "types"> | null | undefined): boolean {
  if (!dataTransfer?.types) return false;
  return Array.from(dataTransfer.types).includes(DUFS_DRAG_MIME);
}

export interface FolderDropTargetOptions {
  destDir: string;
  currentDir: string;
  allowUpload?: boolean;
  onHighlight: (active: boolean, intent: DropIntentPreview | null) => void;
  onDropOnDir?: (e: React.DragEvent, destDir: string) => void;
}

export function createFolderDropHandlers(opts: FolderDropTargetOptions) {
  const normDest = normalizeDirPath(opts.destDir);
  const normCurrent = normalizeDirPath(opts.currentDir);

  return {
    onDragOver(e: React.DragEvent) {
      if (!opts.onDropOnDir) return;
      e.preventDefault();
      e.stopPropagation();
      const internal = hasInternalDragType(e.dataTransfer);
      const isCopy = e.ctrlKey || e.altKey;
      const sameDirMoveBlocked = internal && !isCopy && normDest === normCurrent;
      const uploadBlocked = opts.allowUpload === false;

      if (sameDirMoveBlocked || uploadBlocked) {
        e.dataTransfer.dropEffect = "none";
        opts.onHighlight(false, null);
        return;
      }

      e.dataTransfer.dropEffect = internal ? (isCopy ? "copy" : "move") : "copy";
      opts.onHighlight(true, {
        kind: internal ? (isCopy ? "internal-copy" : "internal-move") : "external-upload",
        destDir: normDest,
      });
    },
    onDragLeave(e: React.DragEvent) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        opts.onHighlight(false, null);
      }
    },
    onDrop(e: React.DragEvent) {
      if (!opts.onDropOnDir) return;
      e.preventDefault();
      e.stopPropagation();
      opts.onHighlight(false, null);
      if (opts.allowUpload === false) return;
      opts.onDropOnDir(e, normDest);
    },
  };
}

export function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const out: FileSystemEntry[] = [];
    const step = () => {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(out);
            return;
          }
          out.push(...batch);
          step();
        },
        (err) => reject(err),
      );
    };
    step();
  });
}

function readEntryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

export interface DroppedFileItem {
  file: File;
  relativePath: string;
}

export interface CollectedDropFiles {
  files: DroppedFileItem[];
  emptyDirs: string[];
}

async function traverseFileSystemEntry(
  entry: FileSystemEntry,
  parentRel: string,
  out: CollectedDropFiles,
): Promise<void> {
  const relPath = parentRel ? `${parentRel}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await readEntryFile(entry as FileSystemFileEntry);
    out.files.push({ file, relativePath: relPath });
    return;
  }
  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const children = await readAllDirectoryEntries(dirEntry.createReader());
    if (children.length === 0) {
      out.emptyDirs.push(relPath);
      return;
    }
    for (const child of children) {
      await traverseFileSystemEntry(child, relPath, out);
    }
  }
}

export async function collectDroppedFiles(dataTransfer: DataTransfer | null | undefined): Promise<CollectedDropFiles> {
  const out: CollectedDropFiles = { files: [], emptyDirs: [] };
  if (!dataTransfer || hasInternalDragType(dataTransfer)) {
    return out;
  }

  const fsEntries: FileSystemEntry[] = [];
  const items = Array.from(dataTransfer.items ?? []);
  const fallbackFiles = Array.from(dataTransfer.files ?? []);
  for (const item of items) {
    if (typeof item.webkitGetAsEntry === "function") {
      const entry = item.webkitGetAsEntry();
      if (entry) fsEntries.push(entry);
    }
  }

  if (fsEntries.length > 0) {
    for (const entry of fsEntries) {
      await traverseFileSystemEntry(entry, "", out);
    }
    return out;
  }

  // Fallback for synthetic DataTransfer / browsers without webkitGetAsEntry
  for (const file of fallbackFiles) {
    out.files.push({ file, relativePath: file.name });
  }
  return out;
}

export function parseInternalDragPayload(rawJson: string): DragEntriesPayload | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as Partial<DragEntriesPayload>;
    if (!parsed || typeof parsed.sourceDir !== "string" || !Array.isArray(parsed.entries)) {
      return null;
    }
    const entries: DragEntryRef[] = parsed.entries.filter(
      (item): item is DragEntryRef =>
        Boolean(item) && typeof item.name === "string" && typeof item.path_type === "string",
    );
    if (entries.length === 0) return null;
    return {
      sourceDir: normalizeDirPath(parsed.sourceDir),
      entries,
    };
  } catch {
    return null;
  }
}

export async function executeInternalDrop(opts: {
  client: DufsClient;
  rawPayload: string;
  destDir: string;
  copyModifier: boolean;
  sourceEntriesLookup?: readonly Entry[];
  sourceDirectoryPerms?: Pick<DirectoryData, "allow_upload" | "allow_delete">;
  resolveConflict: (prompt: ConflictPrompt) => Promise<ConflictDecision>;
}): Promise<{ handled: boolean; noOp: boolean; completed: number; skipped: number; mode: "cut" | "copy" }> {
  const parsed = parseInternalDragPayload(opts.rawPayload);
  if (!parsed) {
    return { handled: false, noOp: true, completed: 0, skipped: 0, mode: "cut" };
  }

  const mode: "cut" | "copy" = opts.copyModifier ? "copy" : "cut";
  const destDir = normalizeDirPath(opts.destDir);

  if (mode === "cut" && parsed.sourceDir === destDir) {
    return { handled: true, noOp: true, completed: 0, skipped: 0, mode };
  }

  const lookupMap = new Map<string, Entry>();
  for (const e of opts.sourceEntriesLookup ?? []) {
    lookupMap.set(e.name, e);
  }

  const fallbackPerms = opts.sourceDirectoryPerms ?? { allow_upload: true, allow_delete: true };
  const resolvedEntries: Entry[] = parsed.entries.map((ref) => {
    const found = lookupMap.get(ref.name);
    if (found) return found;
    return normalizeEntry(
      {
        path_type: ref.path_type,
        name: ref.name,
        mtime: 0,
        size: 0,
      },
      fallbackPerms,
    );
  });

  if (mode === "cut") {
    const blocker = resolvedEntries.find((e) => !canMoveEntry(e));
    if (blocker) {
      throw new Error(`Cannot move "${blocker.name}": ${formatDeniedReason(blocker, "move")}.`);
    }
  }

  const summary = await executeBatchPaste({
    client: opts.client,
    mode,
    sourceDir: parsed.sourceDir,
    entries: resolvedEntries,
    destDir,
    resolveConflict: opts.resolveConflict,
  });

  return {
    handled: true,
    noOp: false,
    completed: summary.completed,
    skipped: summary.skipped,
    mode,
  };
}
