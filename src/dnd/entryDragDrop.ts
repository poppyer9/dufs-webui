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
  downloadUrl?: string | null;
}

export interface DragEntriesPayload {
  origin?: string;
  uriPrefix?: string;
  sourceDir: string;
  entries: DragEntryRef[];
}

export interface DroppedRemoteUrl {
  url: string;
  fileName: string;
}

let activeLocalDragDir: string | null = null;

export function getActiveLocalDragDir(): string | null {
  return activeLocalDragDir;
}

export function clearActiveLocalDrag(): void {
  activeLocalDragDir = null;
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

  const urls: string[] = [];
  const mozPairs: string[] = [];
  const payloadEntries: DragEntryRef[] = [];
  for (const entry of opts.entries) {
    const url = buildEntryDownloadUrl({
      client: opts.client,
      origin: opts.origin,
      dirHref,
      entry,
      allowArchive: opts.allowArchive,
      tokenCache: opts.tokenCache,
    });
    payloadEntries.push({
      name: entry.name,
      path_type: entry.path_type,
      downloadUrl: url,
    });
    if (!url) continue;
    urls.push(url);
    const { fileName } = resolveDownloadFileName(entry);
    mozPairs.push(`${url}\n${fileName.replace(/[\r\n]/g, "_")}`);
  }

  const payload: DragEntriesPayload = {
    origin: opts.origin || undefined,
    uriPrefix: opts.client.uriPrefix,
    sourceDir: dirHref,
    entries: payloadEntries,
  };
  const internalJson = JSON.stringify(payload);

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
  activeLocalDragDir = normalizeDirPath(opts.dirHref);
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
  allowUpload?: boolean;
  onHighlight: (active: boolean, intent: DropIntentPreview | null) => void;
  onDropOnDir?: (e: React.DragEvent, destDir: string) => void;
}

export interface DragOverDecision {
  allowed: boolean;
  dropEffect: DataTransfer["dropEffect"];
  intent: DropIntentPreview | null;
}

export function resolveDragOverDecision(opts: {
  dataTransfer: Pick<DataTransfer, "types"> | null | undefined;
  destDir: string;
  copyModifier: boolean;
  allowUpload?: boolean;
}): DragOverDecision {
  const normDest = normalizeDirPath(opts.destDir);
  const internal = hasInternalDragType(opts.dataTransfer);
  const localDragDir = getActiveLocalDragDir();
  const sameDirMoveBlocked = internal && !opts.copyModifier && localDragDir !== null && normDest === localDragDir;
  const uploadBlocked = opts.allowUpload === false;

  if (sameDirMoveBlocked || uploadBlocked) {
    return { allowed: false, dropEffect: "none", intent: null };
  }

  return {
    allowed: true,
    dropEffect: internal ? (opts.copyModifier ? "copy" : "move") : "copy",
    intent: {
      kind: internal ? (opts.copyModifier ? "internal-copy" : "internal-move") : "external-upload",
      destDir: normDest,
    },
  };
}

export function createFolderDropHandlers(opts: FolderDropTargetOptions) {
  const normDest = normalizeDirPath(opts.destDir);

  return {
    onDragOver(e: React.DragEvent) {
      if (!opts.onDropOnDir) return;
      e.preventDefault();
      e.stopPropagation();
      const decision = resolveDragOverDecision({
        dataTransfer: e.dataTransfer,
        destDir: normDest,
        copyModifier: e.ctrlKey || e.altKey,
        allowUpload: opts.allowUpload,
      });
      e.dataTransfer.dropEffect = decision.dropEffect;
      opts.onHighlight(decision.allowed, decision.intent);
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
    const entries: DragEntryRef[] = parsed.entries
      .filter(
        (item): item is DragEntryRef =>
          Boolean(item) && typeof item.name === "string" && typeof item.path_type === "string",
      )
      .map((item) => ({
        name: item.name,
        path_type: item.path_type,
        ...(typeof item.downloadUrl === "string" || item.downloadUrl === null
          ? { downloadUrl: item.downloadUrl }
          : {}),
      }));
    if (entries.length === 0) return null;
    return {
      ...(typeof parsed.origin === "string" && parsed.origin ? { origin: parsed.origin } : {}),
      ...(typeof parsed.uriPrefix === "string" && parsed.uriPrefix ? { uriPrefix: parsed.uriPrefix } : {}),
      sourceDir: normalizeDirPath(parsed.sourceDir),
      entries,
    };
  } catch {
    return null;
  }
}

export function isSameInstanceDragPayload(
  payload: DragEntriesPayload,
  currentOrigin: string,
  currentUriPrefix: string,
): boolean {
  if (!payload.origin) return true;
  if (payload.origin !== currentOrigin) return false;
  if (payload.uriPrefix && payload.uriPrefix !== currentUriPrefix) return false;
  return true;
}

function fileNameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const last = segments.length > 0 ? decodeURIComponent(segments[segments.length - 1]) : "download";
    if (parsed.searchParams.has("zip") && !last.endsWith(".zip")) {
      return `${last}.zip`;
    }
    return last || "download";
  } catch {
    return "download";
  }
}

function sanitizeDroppedFileName(raw: string, fallbackUrl: string): string {
  const cleaned = raw.replace(/[/\\\0\r\n]/g, "_").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return fileNameFromUrl(fallbackUrl);
  }
  return cleaned;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function extractDroppedRemoteUrls(
  dataTransfer: Pick<DataTransfer, "getData"> | null | undefined,
): DroppedRemoteUrl[] {
  if (!dataTransfer || typeof dataTransfer.getData !== "function") return [];

  const mozRaw = dataTransfer.getData("text/x-moz-url") ?? "";
  if (mozRaw.trim()) {
    const lines = mozRaw.replace(/\r\n/g, "\n").split("\n");
    const out: DroppedRemoteUrl[] = [];
    for (let i = 0; i < lines.length; i += 2) {
      const url = lines[i]?.trim() ?? "";
      const title = lines[i + 1]?.trim() ?? "";
      if (!url || !isHttpUrl(url)) continue;
      out.push({ url, fileName: title ? sanitizeDroppedFileName(title, url) : fileNameFromUrl(url) });
    }
    if (out.length > 0) return out;
  }

  const uriListRaw = dataTransfer.getData("text/uri-list") ?? "";
  if (uriListRaw.trim()) {
    const out: DroppedRemoteUrl[] = [];
    for (const rawLine of uriListRaw.replace(/\r\n/g, "\n").split("\n")) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#") || !isHttpUrl(line)) continue;
      out.push({ url: line, fileName: fileNameFromUrl(line) });
    }
    if (out.length > 0) return out;
  }

  return [];
}

async function fetchCrossOriginOrThrow(
  url: string,
  sourceLabel: string,
  fetchImpl: typeof fetch,
): Promise<Response> {
  try {
    return await fetchImpl(url);
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error(
        `Cross-origin drop from ${sourceLabel} was blocked (likely CORS). Start the source dufs instance with --enable-cors.`,
      );
    }
    throw err;
  }
}

async function fetchRemoteFileEntry(
  url: string,
  fileName: string,
  relativePath: string,
  sourceLabel: string,
  fetchImpl: typeof fetch,
): Promise<DroppedFileItem> {
  const res = await fetchCrossOriginOrThrow(url, sourceLabel, fetchImpl);
  if (!res.ok) {
    throw new Error(`Failed to fetch "${fileName}" from ${sourceLabel} (HTTP ${res.status}).`);
  }
  const blob = await res.blob();
  const type = blob.type || guessDownloadMime(fileName);
  return {
    file: new File([blob], fileName, { type }),
    relativePath,
  };
}

const MAX_REMOTE_DIR_DEPTH = 32;

async function traverseRemoteDufsDirectory(opts: {
  origin: string;
  remoteClient: DufsClient;
  remoteDirPath: string;
  relPrefix: string;
  out: CollectedDropFiles;
  fetchImpl: typeof fetch;
  depth?: number;
}): Promise<boolean> {
  const depth = opts.depth ?? 0;
  if (depth > MAX_REMOTE_DIR_DEPTH) {
    throw new Error(`Remote folder "${opts.relPrefix}" exceeded maximum nesting depth (${MAX_REMOTE_DIR_DEPTH}).`);
  }
  const listUrl = `${opts.origin}${opts.remoteClient.dirUrl(opts.remoteDirPath)}?json`;
  const res = await fetchCrossOriginOrThrow(listUrl, opts.origin, opts.fetchImpl);
  if (res.status === 401 || res.status === 403) {
    return false;
  }
  if (!res.ok) {
    throw new Error(`Failed to list remote folder "${opts.relPrefix}" from ${opts.origin} (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as { paths?: Array<{ name: string; path_type: PathType }> };
  const children = Array.isArray(data.paths) ? data.paths : [];
  if (children.length === 0) {
    opts.out.emptyDirs.push(opts.relPrefix);
    return true;
  }
  for (const child of children) {
    const childRel = `${opts.relPrefix}/${child.name}`;
    if (isDirEntry(child)) {
      const ok = await traverseRemoteDufsDirectory({
        origin: opts.origin,
        remoteClient: opts.remoteClient,
        remoteDirPath: joinDirAndName(opts.remoteDirPath, child.name),
        relPrefix: childRel,
        out: opts.out,
        fetchImpl: opts.fetchImpl,
        depth: depth + 1,
      });
      if (!ok) return false;
    } else {
      const fileUrl = `${opts.origin}${opts.remoteClient.entryUrl(opts.remoteDirPath, child.name, false)}`;
      const item = await fetchRemoteFileEntry(fileUrl, child.name, childRel, opts.origin, opts.fetchImpl);
      opts.out.files.push(item);
    }
  }
  return true;
}

export async function collectCrossInstanceDropFiles(opts: {
  payload?: DragEntriesPayload | null;
  remoteUrls?: readonly DroppedRemoteUrl[];
  fetchImpl?: typeof fetch;
}): Promise<CollectedDropFiles> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const out: CollectedDropFiles = { files: [], emptyDirs: [] };

  if (opts.payload && opts.payload.origin) {
    const origin = opts.payload.origin;
    const remoteClient = new DufsClient({ uriPrefix: opts.payload.uriPrefix ?? "/" });

    for (const entry of opts.payload.entries) {
      const isDir = isDirEntry(entry);
      const { baseName, fileName } = resolveDownloadFileName(entry);

      if (isDir) {
        const remoteDirPath = joinDirAndName(opts.payload.sourceDir, entry.name);
        const dirOut: CollectedDropFiles = { files: [], emptyDirs: [] };
        const listed = await traverseRemoteDufsDirectory({
          origin,
          remoteClient,
          remoteDirPath,
          relPrefix: baseName,
          out: dirOut,
          fetchImpl,
        });
        if (listed) {
          out.files.push(...dirOut.files);
          out.emptyDirs.push(...dirOut.emptyDirs);
        } else if (entry.downloadUrl) {
          const zipItem = await fetchRemoteFileEntry(entry.downloadUrl, fileName, fileName, origin, fetchImpl);
          out.files.push(zipItem);
        } else {
          throw new Error(`Cannot read remote folder "${baseName}" from ${origin} (authentication required).`);
        }
      } else {
        const fileUrl = entry.downloadUrl ?? `${origin}${remoteClient.entryUrl(opts.payload.sourceDir, entry.name, false)}`;
        const item = await fetchRemoteFileEntry(fileUrl, baseName, baseName, origin, fetchImpl);
        out.files.push(item);
      }
    }
    return out;
  }

  for (const remote of opts.remoteUrls ?? []) {
    let sourceLabel = "remote server";
    try {
      sourceLabel = new URL(remote.url).origin;
    } catch {
      // keep default
    }
    const item = await fetchRemoteFileEntry(remote.url, remote.fileName, remote.fileName, sourceLabel, fetchImpl);
    out.files.push(item);
  }
  return out;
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
