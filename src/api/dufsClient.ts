import type { TransferTransport } from "../transfers/transferQueue";

export type DataKind = "Index" | "Edit" | "View";
export type PathType = "Dir" | "SymlinkDir" | "File" | "SymlinkFile";

export interface RawPathItem {
  path_type: PathType;
  name: string;
  mtime: number;
  size: number;
  etag?: string | null;
  allow_upload?: boolean;
  allow_delete?: boolean;
  readonly_descendant?: boolean;
}

export interface Entry {
  path_type: PathType;
  name: string;
  mtime: number;
  size: number;
  etag: string | null;
  allow_upload: boolean;
  allow_delete: boolean;
  readonly_descendant: boolean;
}

export interface IndexPayload {
  href: string;
  kind: DataKind;
  uri_prefix: string;
  allow_upload: boolean;
  allow_delete: boolean;
  allow_search?: boolean;
  allow_archive?: boolean;
  dir_exists?: boolean;
  auth: boolean;
  user: string | null;
  paths?: RawPathItem[];
  editable?: boolean;
}

export interface DirectoryData {
  href: string;
  kind: "Index";
  uri_prefix: string;
  allow_upload: boolean;
  allow_delete: boolean;
  allow_search: boolean;
  allow_archive: boolean;
  dir_exists: boolean;
  auth: boolean;
  user: string | null;
  paths: Entry[];
}

export type InitialBootState =
  | { mode: "index"; directory: DirectoryData }
  | {
      mode: "entry";
      openAction: "edit" | "quick-look";
      entryHref: string;
      parentHref: string;
      targetName: string;
      editable: boolean;
      payload: IndexPayload;
    };

export type DufsErrorCode =
  | "upload-disabled"
  | "delete-disabled"
  | "readonly-descendant"
  | "already-exists"
  | "destination-exists"
  | "is-a-directory"
  | "archive-disabled"
  | "hash-disabled"
  | "invalid-path"
  | "invalid-destination"
  | "forbidden"
  | "missing-upload-offset"
  | "invalid-upload-offset"
  | string;

export class DufsApiError extends Error {
  readonly status: number;
  readonly code: DufsErrorCode | null;

  constructor(status: number, code: DufsErrorCode | null, message: string) {
    super(message);
    this.name = "DufsApiError";
    this.status = status;
    this.code = code;
  }
}

export function formatDufsErrorMessage(err: unknown): string {
  if (err instanceof DufsApiError) {
    switch (err.code) {
      case "upload-disabled":
        return "Uploads are disabled for this directory.";
      case "delete-disabled":
        return "Deletion or overwrite is disabled for this path.";
      case "readonly-descendant":
        return "Operation blocked: target contains a read-only descendant.";
      case "already-exists":
      case "destination-exists":
        return "An entry with that name already exists at the destination.";
      case "is-a-directory":
        return "Operation cannot be performed on a directory.";
      case "archive-disabled":
        return "Archive (.zip) downloads are disabled on this server.";
      case "hash-disabled":
        return "SHA-256 hash computation is disabled on this server.";
      case "invalid-path":
      case "invalid-destination":
        return "The requested path or destination is invalid.";
      default:
        return err.code ? `${err.code}: ${err.message}` : err.message;
    }
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

export interface DufsTransport {
  request(url: string, init?: RequestInit): Promise<Response>;
  resolveMediaUrl?(entryPath: string): string | undefined;
  resolveDownloadUrl?(entryPath: string, isDir: boolean): string | undefined;
  transferTransport?: TransferTransport;
}

export class FetchDufsTransport implements DufsTransport {
  request(url: string, init?: RequestInit): Promise<Response> {
    return fetch(url, init);
  }
}

export type PreviewSliceMode = "full" | "head" | "tail" | "range";

export interface PreviewSliceRequest {
  mode: PreviewSliceMode;
  start?: number;
  length?: number;
  totalSize?: number;
  signal?: AbortSignal;
}

export interface PreviewSliceResponse {
  text: string;
  bytes: Uint8Array;
  charset: string;
  status: number;
  contentRange: string | null;
  totalSize: number | null;
  start: number;
  end: number;
  isBinary: boolean;
}

export function isDirEntry(entry: Pick<Entry, "path_type">): boolean {
  return entry.path_type === "Dir" || entry.path_type === "SymlinkDir";
}

export function isSymlinkEntry(entry: Pick<Entry, "path_type">): boolean {
  return entry.path_type === "SymlinkDir" || entry.path_type === "SymlinkFile";
}

export function decodeBase64Utf8(base64String: string): string {
  const binString = atob(base64String.trim());
  const bytes = new Uint8Array(binString.length);
  for (let i = 0; i < binString.length; i++) {
    bytes[i] = binString.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export function normalizeUriPrefix(prefix?: string | null): string {
  if (!prefix || prefix === "/") return "/";
  let clean = prefix.trim();
  if (!clean.startsWith("/")) clean = `/${clean}`;
  if (!clean.endsWith("/")) clean = `${clean}/`;
  return clean.replace(/\/+/g, "/");
}

export function normalizeDirPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed === "/") return "/";
  const parts: string[] = [];
  for (const seg of trimmed.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.length === 0 ? "/" : `/${parts.join("/")}`;
}

export function getParentDirHref(dirHref: string): string {
  const norm = normalizeDirPath(dirHref);
  if (norm === "/") return "/";
  const idx = norm.lastIndexOf("/");
  return idx <= 0 ? "/" : norm.slice(0, idx);
}

export function splitParentAndName(entryHref: string): { parentHref: string; name: string } {
  const norm = normalizeDirPath(entryHref);
  if (norm === "/") return { parentHref: "/", name: "" };
  const idx = norm.lastIndexOf("/");
  return {
    parentHref: idx <= 0 ? "/" : norm.slice(0, idx),
    name: norm.slice(idx + 1),
  };
}

export function joinDirAndName(dirHref: string, name: string): string {
  const cleanDir = normalizeDirPath(dirHref);
  const cleanName = name.replace(/^\/+|\/+$/g, "");
  if (!cleanName) return cleanDir;
  return cleanDir === "/" ? `/${cleanName}` : `${cleanDir}/${cleanName}`;
}

export function encodePathSegments(path: string): string {
  return path
    .split("/")
    .filter((s) => s.length > 0)
    .map((s) => encodeURIComponent(s))
    .join("/");
}

export function buildDirUrl(uriPrefix: string, dirHref: string): string {
  const prefix = normalizeUriPrefix(uriPrefix);
  const norm = normalizeDirPath(dirHref);
  if (norm === "/") return prefix;
  return `${prefix}${encodePathSegments(norm)}/`;
}

export function buildDirJsonUrl(uriPrefix: string, dirHref: string): string {
  return `${buildDirUrl(uriPrefix, dirHref)}?json`;
}

export function buildEntryUrl(
  uriPrefix: string,
  dirHref: string,
  name: string,
  isDir = false,
): string {
  return buildAbsolutePathUrl(uriPrefix, joinDirAndName(dirHref, name), isDir);
}

export function buildAbsolutePathUrl(uriPrefix: string, entryPath: string, isDir = false): string {
  const prefix = normalizeUriPrefix(uriPrefix);
  const norm = normalizeDirPath(entryPath);
  if (norm === "/") return prefix;
  const encoded = encodePathSegments(norm);
  return isDir ? `${prefix}${encoded}/` : `${prefix}${encoded}`;
}

function decodePathSegment(seg: string): string {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

export function getUriPrefixLabel(uriPrefix?: string | null): string | null {
  const prefix = normalizeUriPrefix(uriPrefix);
  if (prefix === "/") return null;
  const segments = prefix.split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  if (!last) return null;
  const decoded = decodePathSegment(last).trim();
  return decoded.length > 0 ? decoded : null;
}

export function browserPathToDirHref(uriPrefix: string, pathname: string): string {
  const prefix = normalizeUriPrefix(uriPrefix);
  let rel = pathname;
  if (prefix !== "/") {
    const barePrefix = prefix.slice(0, -1);
    if (rel === barePrefix || rel === prefix) {
      return "/";
    }
    if (rel.startsWith(prefix)) {
      rel = rel.slice(prefix.length);
    } else if (rel.startsWith(barePrefix + "/")) {
      rel = rel.slice(barePrefix.length + 1);
    }
  }
  const decodedSegments = rel
    .split("/")
    .filter((s) => s.length > 0)
    .map(decodePathSegment);
  return decodedSegments.length === 0 ? "/" : `/${decodedSegments.join("/")}`;
}

export function normalizeEntry(raw: RawPathItem, parent: Pick<IndexPayload, "allow_upload" | "allow_delete">): Entry {
  return {
    path_type: raw.path_type,
    name: raw.name,
    mtime: raw.mtime,
    size: raw.size,
    etag: raw.etag ?? null,
    allow_upload: raw.allow_upload ?? Boolean(parent.allow_upload),
    allow_delete: raw.allow_delete ?? Boolean(parent.allow_delete),
    readonly_descendant: raw.readonly_descendant ?? false,
  };
}

export function normalizeDirectoryPayload(payload: IndexPayload): DirectoryData {
  const allowUpload = Boolean(payload.allow_upload);
  const allowDelete = Boolean(payload.allow_delete);
  return {
    href: normalizeDirPath(payload.href),
    kind: "Index",
    uri_prefix: normalizeUriPrefix(payload.uri_prefix),
    allow_upload: allowUpload,
    allow_delete: allowDelete,
    allow_search: Boolean(payload.allow_search),
    allow_archive: Boolean(payload.allow_archive),
    dir_exists: payload.dir_exists ?? true,
    auth: Boolean(payload.auth),
    user: payload.user ?? null,
    paths: (payload.paths ?? []).map((item) => normalizeEntry(item, { allow_upload: allowUpload, allow_delete: allowDelete })),
  };
}

export function parseInitialPayload(base64Payload: string): InitialBootState {
  const jsonText = decodeBase64Utf8(base64Payload);
  const payload = JSON.parse(jsonText) as IndexPayload;
  if (payload.kind === "Index") {
    return { mode: "index", directory: normalizeDirectoryPayload(payload) };
  }
  const entryHref = normalizeDirPath(payload.href);
  const { parentHref, name } = splitParentAndName(entryHref);
  return {
    mode: "entry",
    openAction:
      payload.kind === "Edit" && Boolean(payload.editable) && Boolean(payload.allow_upload) && Boolean(payload.allow_delete)
        ? "edit"
        : "quick-look",
    entryHref,
    parentHref,
    targetName: name,
    editable: Boolean(payload.editable),
    payload,
  };
}

function detectCharset(contentType: string | null): string {
  if (!contentType) return "utf-8";
  const match = /charset=([^;\s]+)/i.exec(contentType);
  return match?.[1]?.trim().toLowerCase() || "utf-8";
}

function detectUtf16Bom(bytes: Uint8Array): "utf-16le" | "utf-16be" | null {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  }
  return null;
}

export function decodeBytesWithFallback(bytes: Uint8Array, charset = "utf-8"): string {
  const bomCharset = detectUtf16Bom(bytes);
  const targetCharset = charset === "utf-8" && bomCharset ? bomCharset : charset;
  try {
    return new TextDecoder(targetCharset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function looksBinary(bytes: Uint8Array): boolean {
  if (detectUtf16Bom(bytes) !== null) return false;
  const sampleLen = Math.min(bytes.length, 1024);
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 7 || (b > 14 && b < 32 && b !== 27)) {
      suspicious++;
    }
  }
  return sampleLen > 0 && suspicious / sampleLen > 0.1;
}

function parseContentRangeTotal(contentRange: string | null): { start: number; end: number; total: number | null } | null {
  if (!contentRange) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange.trim());
  if (!match) return null;
  return {
    start: Number(match[1]),
    end: Number(match[2]),
    total: match[3] === "*" ? null : Number(match[3]),
  };
}

async function assertOk(res: Response): Promise<Response> {
  if (res.status >= 200 && res.status < 300) return res;
  const code = res.headers.get("x-dufs-error-code");
  let text = "";
  try {
    text = await res.text();
  } catch {
    text = "";
  }
  throw new DufsApiError(res.status, code, text || `HTTP ${res.status}`);
}

export class DufsClient {
  uriPrefix: string;
  private readonly transport: DufsTransport;

  constructor(options?: { uriPrefix?: string; transport?: DufsTransport }) {
    this.uriPrefix = normalizeUriPrefix(options?.uriPrefix ?? "/");
    this.transport = options?.transport ?? new FetchDufsTransport();
  }

  get transferTransport(): TransferTransport | undefined {
    return this.transport.transferTransport;
  }

  dirUrl(dirHref: string): string {
    return buildDirUrl(this.uriPrefix, dirHref);
  }

  entryUrl(dirHref: string, name: string, isDir = false): string {
    return buildEntryUrl(this.uriPrefix, dirHref, name, isDir);
  }

  mediaUrl(dirHref: string, name: string): string {
    const resolved = this.transport.resolveMediaUrl?.(joinDirAndName(dirHref, name));
    return resolved ?? this.entryUrl(dirHref, name, false);
  }

  downloadUrl(dirHref: string, name: string, isDir = false): string {
    const resolved = this.transport.resolveDownloadUrl?.(joinDirAndName(dirHref, name), isDir);
    if (resolved) return resolved;
    const baseUrl = this.entryUrl(dirHref, name, isDir);
    return isDir ? `${baseUrl}?zip` : baseUrl;
  }

  private async getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
    const res = await assertOk(
      await this.transport.request(url, {
        method: "GET",
        cache: "no-store",
        signal,
      }),
    );
    return (await res.json()) as T;
  }

  async listDirectory(dirHref: string, signal?: AbortSignal): Promise<DirectoryData> {
    const payload = await this.getJson<IndexPayload>(buildDirJsonUrl(this.uriPrefix, dirHref), signal);
    const dir = normalizeDirectoryPayload(payload);
    this.uriPrefix = dir.uri_prefix;
    return dir;
  }

  async searchDirectory(dirHref: string, query: string, signal?: AbortSignal): Promise<DirectoryData> {
    const url = `${buildDirUrl(this.uriPrefix, dirHref)}?q=${encodeURIComponent(query)}&json`;
    const payload = await this.getJson<IndexPayload>(url, signal);
    return normalizeDirectoryPayload(payload);
  }

  async statEntry(
    entryPath: string,
    parentPerms: Pick<IndexPayload, "allow_upload" | "allow_delete"> = {
      allow_upload: false,
      allow_delete: false,
    },
    signal?: AbortSignal,
  ): Promise<Entry> {
    const raw = await this.getJson<RawPathItem>(`${buildAbsolutePathUrl(this.uriPrefix, entryPath)}?json`, signal);
    return normalizeEntry(raw, parentPerms);
  }

  async fetchPreviewSlice(entryPath: string, req: PreviewSliceRequest): Promise<PreviewSliceResponse> {
    const url = buildAbsolutePathUrl(this.uriPrefix, entryPath, false);
    const length = req.length ?? 65_536;
    const headers: Record<string, string> = {};

    if (req.mode === "head") {
      headers["Range"] = `bytes=0-${Math.max(0, length - 1)}`;
    } else if (req.mode === "range") {
      const start = Math.max(0, req.start ?? 0);
      const end = Math.max(start, start + length - 1);
      headers["Range"] = `bytes=${start}-${end}`;
    } else if (req.mode === "tail") {
      if (typeof req.totalSize === "number" && req.totalSize > 0) {
        const start = Math.max(0, req.totalSize - length);
        const end = req.totalSize - 1;
        headers["Range"] = `bytes=${start}-${end}`;
      } else {
        headers["Range"] = `bytes=-${length}`;
      }
    }

    const res = await assertOk(
      await this.transport.request(url, {
        method: "GET",
        headers,
        cache: "no-store",
        signal: req.signal,
      }),
    );

    const buf = new Uint8Array(await res.arrayBuffer());
    const contentRange = res.headers.get("content-range");
    const parsedRange = parseContentRangeTotal(contentRange);
    const charset = detectCharset(res.headers.get("content-type"));
    const isBinary = looksBinary(buf);

    return {
      text: isBinary ? "" : decodeBytesWithFallback(buf, charset),
      bytes: buf,
      charset,
      status: res.status,
      contentRange,
      totalSize: parsedRange?.total ?? req.totalSize ?? (res.status === 200 ? buf.length : null),
      start: parsedRange?.start ?? (req.start ?? 0),
      end: parsedRange?.end ?? Math.max(0, buf.length - 1),
      isBinary,
    };
  }

  async fetchFullText(entryPath: string, signal?: AbortSignal): Promise<string> {
    const url = buildAbsolutePathUrl(this.uriPrefix, entryPath, false);
    const res = await assertOk(
      await this.transport.request(url, {
        method: "GET",
        cache: "no-store",
        signal,
      }),
    );
    const buf = new Uint8Array(await res.arrayBuffer());
    const charset = detectCharset(res.headers.get("content-type"));
    return decodeBytesWithFallback(buf, charset);
  }

  async saveText(entryPath: string, content: string, signal?: AbortSignal): Promise<void> {
    const url = buildAbsolutePathUrl(this.uriPrefix, entryPath, false);
    await assertOk(
      await this.transport.request(url, {
        method: "PUT",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: content,
        signal,
      }),
    );
  }

  async createDirectory(dirPath: string, signal?: AbortSignal): Promise<void> {
    const url = buildAbsolutePathUrl(this.uriPrefix, dirPath, true);
    await assertOk(
      await this.transport.request(url, {
        method: "MKCOL",
        signal,
      }),
    );
  }

  async deleteEntry(entryPath: string, isDir = false, signal?: AbortSignal): Promise<void> {
    const url = buildAbsolutePathUrl(this.uriPrefix, entryPath, isDir);
    await assertOk(
      await this.transport.request(url, {
        method: "DELETE",
        signal,
      }),
    );
  }

  async moveEntry(srcPath: string, destPath: string, overwrite = false, isDir = false, signal?: AbortSignal): Promise<void> {
    const srcUrl = buildAbsolutePathUrl(this.uriPrefix, srcPath, isDir);
    const destUrl = buildAbsolutePathUrl(this.uriPrefix, destPath, isDir);
    await assertOk(
      await this.transport.request(srcUrl, {
        method: "MOVE",
        headers: {
          Destination: destUrl,
          Overwrite: overwrite ? "T" : "F",
        },
        signal,
      }),
    );
  }

  async copyFile(srcPath: string, destPath: string, overwrite = false, signal?: AbortSignal): Promise<void> {
    const srcUrl = buildAbsolutePathUrl(this.uriPrefix, srcPath, false);
    const destUrl = buildAbsolutePathUrl(this.uriPrefix, destPath, false);
    await assertOk(
      await this.transport.request(srcUrl, {
        method: "COPY",
        headers: {
          Destination: destUrl,
          Overwrite: overwrite ? "T" : "F",
        },
        signal,
      }),
    );
  }

  async computeSha256(entryPath: string, signal?: AbortSignal): Promise<string> {
    const url = `${buildAbsolutePathUrl(this.uriPrefix, entryPath, false)}?hash`;
    const res = await assertOk(
      await this.transport.request(url, {
        method: "GET",
        cache: "no-store",
        signal,
      }),
    );
    return (await res.text()).trim();
  }

  async mintShareToken(entryPath: string, isDir = false, signal?: AbortSignal): Promise<string> {
    const url = `${buildAbsolutePathUrl(this.uriPrefix, entryPath, isDir)}?tokengen`;
    const res = await assertOk(
      await this.transport.request(url, {
        method: "GET",
        cache: "no-store",
        signal,
      }),
    );
    return (await res.text()).trim();
  }

  async headEntry(
    entryPath: string,
    isDir = false,
    signal?: AbortSignal,
  ): Promise<{ exists: boolean; contentLength: number | null; etag: string | null; status: number }> {
    const url = buildAbsolutePathUrl(this.uriPrefix, entryPath, isDir);
    const res = await this.transport.request(url, {
      method: "HEAD",
      cache: "no-store",
      signal,
    });
    if (res.status === 404) {
      return { exists: false, contentLength: null, etag: null, status: 404 };
    }
    await assertOk(res);
    const lenHeader = res.headers.get("content-length");
    return {
      exists: true,
      contentLength: lenHeader !== null ? Number(lenHeader) : null,
      etag: res.headers.get("etag"),
      status: res.status,
    };
  }

  async uploadFile(
    entryPath: string,
    body: Blob | Uint8Array | string,
    options?: { append?: boolean; signal?: AbortSignal },
  ): Promise<void> {
    const url = buildAbsolutePathUrl(this.uriPrefix, entryPath, false);
    if (options?.append) {
      await assertOk(
        await this.transport.request(url, {
          method: "PATCH",
          headers: { "X-Update-Range": "append" },
          body: body as BodyInit,
          signal: options.signal,
        }),
      );
      return;
    }
    await assertOk(
      await this.transport.request(url, {
        method: "PUT",
        body: body as BodyInit,
        signal: options?.signal,
      }),
    );
  }

  async checkAuth(login = false, dirHref = "/", signal?: AbortSignal): Promise<string> {
    const url = `${buildDirUrl(this.uriPrefix, dirHref)}${login ? "?login" : ""}`;
    const res = await assertOk(
      await this.transport.request(url, {
        method: "CHECKAUTH",
        cache: "no-store",
        signal,
      }),
    );
    return (await res.text()).trim();
  }

  async logout(signal?: AbortSignal): Promise<void> {
    const url = buildDirUrl(this.uriPrefix, "/");
    await this.transport.request(url, {
      method: "LOGOUT",
      cache: "no-store",
      signal,
    });
  }
}
