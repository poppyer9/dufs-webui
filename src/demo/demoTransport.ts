import {
  browserPathToDirHref,
  normalizeDirPath,
  normalizeUriPrefix,
  splitParentAndName,
  type DufsTransport,
  type IndexPayload,
  type RawPathItem,
} from "../api/dufsClient";
import type { TransferAttempt, TransferTransport } from "../transfers/transferQueue";
import { createDemoSeedFiles, type DemoSeedFile } from "./demoSeed";

interface DemoFileNode {
  kind: "file";
  bytes: Uint8Array;
  mtime: number;
  etag: string;
}

interface DemoDirNode {
  kind: "dir";
  mtime: number;
}

type DemoNode = DemoFileNode | DemoDirNode;

const encoder = new TextEncoder();

const MIME_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  json: "application/json",
  jsonl: "application/x-ndjson",
  csv: "text/csv; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  log: "text/plain; charset=utf-8",
  yaml: "text/yaml; charset=utf-8",
  yml: "text/yaml; charset=utf-8",
  py: "text/x-python; charset=utf-8",
  ts: "text/typescript; charset=utf-8",
  js: "text/javascript; charset=utf-8",
};

function guessMimeType(path: string): string {
  const idx = path.lastIndexOf(".");
  if (idx === -1) return "application/octet-stream";
  const ext = path.slice(idx + 1).toLowerCase();
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

function toBytes(content: string | Uint8Array): Uint8Array {
  return typeof content === "string" ? encoder.encode(content) : new Uint8Array(content);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(status: number, code: string, message: string): Response {
  return new Response(message, {
    status,
    headers: { "x-dufs-error-code": code },
  });
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Build a minimal uncompressed (STORED) ZIP archive from in-memory file entries.
 */
function buildStoredZip(files: Array<{ name: string; bytes: Uint8Array }>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const sum = crc32(file.bytes);
    const size = file.bytes.length;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, sum, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, sum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, file.bytes);
    centralParts.push(central);
    offset += local.length + file.bytes.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + end.length);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(end, pos);
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle?.digest) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await crypto.subtle.digest("SHA-256", copy);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return crc32(bytes).toString(16).padStart(8, "0");
}

function parseRangeHeader(header: string | null, totalSize: number): { start: number; end: number } | null {
  if (!header) return null;
  const suffix = /^bytes=-(\d+)$/i.exec(header.trim());
  if (suffix) {
    const len = Number(suffix[1]);
    if (totalSize === 0) return { start: 0, end: 0 };
    const start = Math.max(0, totalSize - len);
    return { start, end: totalSize - 1 };
  }
  const explicit = /^bytes=(\d+)-(\d*)$/i.exec(header.trim());
  if (!explicit) return null;
  const start = Number(explicit[1]);
  const end = explicit[2] ? Math.min(totalSize - 1, Number(explicit[2])) : totalSize - 1;
  if (start > end || start >= totalSize) return null;
  return { start, end };
}

/**
 * In-memory `DufsTransport` + `TransferTransport` backing the browser-only live demo.
 */
export class DemoDufsTransport implements DufsTransport {
  readonly uriPrefix: string;
  private readonly nodes = new Map<string, DemoNode>();
  private readonly blobUrls = new Map<string, string>();
  private etagCounter = 1;

  readonly transferTransport: TransferTransport = {
    head: async (url) => {
      const path = this.urlToEntryPath(url);
      const node = this.nodes.get(path);
      if (!node || node.kind !== "file") return { status: 404, contentLength: null };
      return { status: 200, contentLength: node.bytes.length };
    },
    upload: (opts): TransferAttempt => {
      let aborted = false;
      const promise = (async () => {
        const bytes = new Uint8Array(await opts.body.arrayBuffer());
        if (aborted) throw new DOMException("Upload aborted", "AbortError");
        const path = this.urlToEntryPath(opts.url);
        const existing = this.nodes.get(path);
        if (opts.method === "PATCH" && opts.headers?.["X-Update-Range"] === "append") {
          const prev = existing && existing.kind === "file" ? existing.bytes : new Uint8Array(0);
          const merged = new Uint8Array(prev.length + bytes.length);
          merged.set(prev, 0);
          merged.set(bytes, prev.length);
          this.writeFileNode(path, merged);
        } else {
          this.writeFileNode(path, bytes);
        }
        opts.onProgress(bytes.length, bytes.length);
        return { status: 201, errorCode: null, statusText: "Created" };
      })();
      return {
        abort: () => {
          aborted = true;
        },
        promise,
      };
    },
  };

  constructor(options?: { uriPrefix?: string; seedFiles?: DemoSeedFile[] }) {
    this.uriPrefix = normalizeUriPrefix(options?.uriPrefix ?? "/");
    const now = Date.now();
    this.nodes.set("/", { kind: "dir", mtime: now });
    for (const file of options?.seedFiles ?? createDemoSeedFiles(now)) {
      this.writeFileNode(file.path, toBytes(file.content), file.mtime ?? now);
    }
  }

  private nextEtag(): string {
    return `"demo-${this.etagCounter++}"`;
  }

  private ensureParentDirs(entryPath: string, mtime: number): void {
    const norm = normalizeDirPath(entryPath);
    const parts = norm.split("/").filter(Boolean);
    let cur = "";
    for (let i = 0; i < parts.length - 1; i++) {
      cur += `/${parts[i]}`;
      if (!this.nodes.has(cur)) {
        this.nodes.set(cur, { kind: "dir", mtime });
      }
    }
  }

  private writeFileNode(rawPath: string, bytes: Uint8Array, mtime: number = Date.now()): void {
    const path = normalizeDirPath(rawPath);
    this.ensureParentDirs(path, mtime);
    this.revokeCachedUrls(path);
    this.nodes.set(path, {
      kind: "file",
      bytes,
      mtime,
      etag: this.nextEtag(),
    });
  }

  private revokeCachedUrls(prefixPath: string): void {
    if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
    for (const [key, blobUrl] of this.blobUrls.entries()) {
      if (key === prefixPath || key.startsWith(`${prefixPath}/`) || key.startsWith(`zip:${prefixPath}`)) {
        URL.revokeObjectURL(blobUrl);
        this.blobUrls.delete(key);
      }
    }
  }

  private directChildCount(dirPath: string): number {
    const prefix = dirPath === "/" ? "/" : `${dirPath}/`;
    let count = 0;
    for (const path of this.nodes.keys()) {
      if (path === dirPath || !path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (rest && !rest.includes("/")) count++;
    }
    return count;
  }

  private makeRawItemForPath(path: string, displayName: string): RawPathItem | null {
    const node = this.nodes.get(path);
    if (!node) return null;
    return {
      path_type: node.kind === "dir" ? "Dir" : "File",
      name: displayName,
      mtime: node.mtime,
      size: node.kind === "dir" ? this.directChildCount(path) : node.bytes.length,
      etag: node.kind === "file" ? node.etag : null,
      allow_upload: true,
      allow_delete: true,
    };
  }

  private urlToEntryPath(rawUrl: string): string {
    const url = new URL(rawUrl, "http://demo.local");
    return browserPathToDirHref(this.uriPrefix, url.pathname);
  }

  private readHeader(headers: HeadersInit | undefined, name: string): string | null {
    if (!headers) return null;
    const target = name.toLowerCase();
    if (headers instanceof Headers) return headers.get(name);
    if (Array.isArray(headers)) {
      const found = headers.find(([k]) => k.toLowerCase() === target);
      return found ? found[1] : null;
    }
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === target) return v;
    }
    return null;
  }

  resolveMediaUrl(entryPath: string): string | undefined {
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return undefined;
    const norm = normalizeDirPath(entryPath);
    const cached = this.blobUrls.get(norm);
    if (cached) return cached;
    const node = this.nodes.get(norm);
    if (!node || node.kind !== "file") return undefined;
    const copy = new Uint8Array(node.bytes.byteLength);
    copy.set(node.bytes);
    const url = URL.createObjectURL(new Blob([copy], { type: guessMimeType(norm) }));
    this.blobUrls.set(norm, url);
    return url;
  }

  resolveDownloadUrl(entryPath: string, isDir: boolean): string | undefined {
    if (!isDir) return this.resolveMediaUrl(entryPath);
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return undefined;
    const norm = normalizeDirPath(entryPath);
    const prefix = norm === "/" ? "/" : `${norm}/`;
    const files: Array<{ name: string; bytes: Uint8Array }> = [];
    for (const [path, node] of this.nodes.entries()) {
      if (node.kind === "file" && path.startsWith(prefix)) {
        files.push({ name: path.slice(prefix.length), bytes: node.bytes });
      }
    }
    const zipBytes = buildStoredZip(files);
    const copy = new Uint8Array(zipBytes.byteLength);
    copy.set(zipBytes);
    return URL.createObjectURL(new Blob([copy], { type: "application/zip" }));
  }

  async request(rawUrl: string, init?: RequestInit): Promise<Response> {
    if (init?.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const url = new URL(rawUrl, "http://demo.local");
    const method = (init?.method ?? "GET").toUpperCase();
    const path = browserPathToDirHref(this.uriPrefix, url.pathname);
    const node = this.nodes.get(path);

    if (method === "CHECKAUTH") {
      return new Response("demo", { status: 200 });
    }
    if (method === "LOGOUT") {
      return new Response("", { status: 200 });
    }

    if (method === "HEAD") {
      if (!node) return new Response(null, { status: 404 });
      if (node.kind === "dir") return new Response(null, { status: 200 });
      return new Response(null, {
        status: 200,
        headers: {
          "Content-Length": String(node.bytes.length),
          ETag: node.etag,
        },
      });
    }

    if (method === "GET") {
      const hasJson = url.searchParams.has("json");
      const query = url.searchParams.get("q");

      if (hasJson && query !== null) {
        if (!node || node.kind !== "dir") {
          return errorResponse(404, "not-found", "Directory not found");
        }
        const needle = query.trim().toLowerCase();
        const prefix = path === "/" ? "/" : `${path}/`;
        const hits: RawPathItem[] = [];
        for (const [candidatePath] of this.nodes.entries()) {
          if (candidatePath === path || !candidatePath.startsWith(prefix)) continue;
          const rel = candidatePath.slice(prefix.length);
          if (rel.toLowerCase().includes(needle)) {
            const item = this.makeRawItemForPath(candidatePath, rel);
            if (item) hits.push(item);
          }
        }
        const payload: IndexPayload = {
          href: path,
          kind: "Index",
          uri_prefix: this.uriPrefix,
          allow_upload: true,
          allow_delete: true,
          allow_search: true,
          allow_archive: true,
          dir_exists: true,
          auth: false,
          user: null,
          paths: hits,
        };
        return jsonResponse(payload);
      }

      if (hasJson) {
        if (!node) return errorResponse(404, "not-found", "Path not found");
        if (node.kind === "file") {
          const { name } = splitParentAndName(path);
          return jsonResponse(this.makeRawItemForPath(path, name));
        }
        const prefix = path === "/" ? "/" : `${path}/`;
        const items: RawPathItem[] = [];
        for (const candidatePath of this.nodes.keys()) {
          if (candidatePath === path || !candidatePath.startsWith(prefix)) continue;
          const rest = candidatePath.slice(prefix.length);
          if (rest && !rest.includes("/")) {
            const item = this.makeRawItemForPath(candidatePath, rest);
            if (item) items.push(item);
          }
        }
        const payload: IndexPayload = {
          href: path,
          kind: "Index",
          uri_prefix: this.uriPrefix,
          allow_upload: true,
          allow_delete: true,
          allow_search: true,
          allow_archive: true,
          dir_exists: true,
          auth: false,
          user: null,
          paths: items,
        };
        return jsonResponse(payload);
      }

      if (!node || node.kind !== "file") {
        if (url.searchParams.has("tokengen") && node) {
          return new Response(`demo-token-${crc32(encoder.encode(path)).toString(16)}`, { status: 200 });
        }
        return errorResponse(404, "not-found", "File not found");
      }

      if (url.searchParams.has("hash")) {
        return new Response(await sha256Hex(node.bytes), { status: 200 });
      }
      if (url.searchParams.has("tokengen")) {
        return new Response(`demo-token-${crc32(encoder.encode(path)).toString(16)}`, { status: 200 });
      }

      const rangeHeader = this.readHeader(init?.headers, "Range");
      const parsed = parseRangeHeader(rangeHeader, node.bytes.length);
      if (parsed) {
        const slice = node.bytes.slice(parsed.start, parsed.end + 1);
        const bodyCopy = new Uint8Array(slice.byteLength);
        bodyCopy.set(slice);
        return new Response(bodyCopy, {
          status: 206,
          headers: {
            "Content-Type": guessMimeType(path),
            "Content-Range": `bytes ${parsed.start}-${parsed.end}/${node.bytes.length}`,
            "Content-Length": String(slice.length),
          },
        });
      }

      const fullCopy = new Uint8Array(node.bytes.byteLength);
      fullCopy.set(node.bytes);
      return new Response(fullCopy, {
        status: 200,
        headers: {
          "Content-Type": guessMimeType(path),
          "Content-Length": String(node.bytes.length),
          ETag: node.etag,
        },
      });
    }

    if (method === "MKCOL") {
      if (this.nodes.has(path)) {
        return errorResponse(405, "already-exists", "Directory already exists");
      }
      this.ensureParentDirs(path, Date.now());
      this.nodes.set(path, { kind: "dir", mtime: Date.now() });
      return new Response("", { status: 201 });
    }

    if (method === "PUT") {
      const body = init?.body;
      let bytes: Uint8Array;
      if (typeof body === "string") {
        bytes = encoder.encode(body);
      } else if (body instanceof Uint8Array) {
        bytes = new Uint8Array(body);
      } else if (body instanceof Blob) {
        bytes = new Uint8Array(await body.arrayBuffer());
      } else {
        bytes = new Uint8Array(0);
      }
      this.writeFileNode(path, bytes);
      return new Response("", { status: 201 });
    }

    if (method === "DELETE") {
      if (path === "/") return errorResponse(403, "forbidden", "Cannot delete root");
      if (!node) return errorResponse(404, "not-found", "Path not found");
      this.revokeCachedUrls(path);
      if (node.kind === "file") {
        this.nodes.delete(path);
      } else {
        const prefix = `${path}/`;
        for (const key of [...this.nodes.keys()]) {
          if (key === path || key.startsWith(prefix)) {
            this.nodes.delete(key);
          }
        }
      }
      return new Response(null, { status: 204 });
    }

    if (method === "MOVE" || method === "COPY") {
      if (!node) return errorResponse(404, "not-found", "Source not found");
      const rawDest = this.readHeader(init?.headers, "Destination");
      if (!rawDest) return errorResponse(400, "invalid-destination", "Missing Destination header");
      const destPath = this.urlToEntryPath(rawDest);
      const overwrite = this.readHeader(init?.headers, "Overwrite") !== "F";
      if (!overwrite && this.nodes.has(destPath)) {
        return errorResponse(412, "destination-exists", "Destination exists");
      }

      if (method === "COPY") {
        if (node.kind === "dir") {
          return errorResponse(400, "is-a-directory", "Cannot COPY directory directly");
        }
        this.writeFileNode(destPath, new Uint8Array(node.bytes), Date.now());
        return new Response("", { status: 201 });
      }

      if (destPath === path || destPath.startsWith(`${path}/`)) {
        return errorResponse(400, "invalid-destination", "Cannot move into self");
      }
      this.ensureParentDirs(destPath, Date.now());
      this.revokeCachedUrls(path);
      this.revokeCachedUrls(destPath);

      if (node.kind === "file") {
        this.nodes.delete(path);
        this.writeFileNode(destPath, node.bytes, Date.now());
      } else {
        const srcPrefix = `${path}/`;
        const moved: Array<[string, DemoNode]> = [];
        for (const [k, v] of [...this.nodes.entries()]) {
          if (k === path || k.startsWith(srcPrefix)) {
            const rel = k === path ? "" : k.slice(path.length);
            moved.push([`${destPath}${rel}`, v]);
            this.nodes.delete(k);
          }
        }
        for (const [newPath, item] of moved) {
          this.nodes.set(newPath, { ...item, mtime: Date.now() });
        }
      }
      return new Response("", { status: 201 });
    }

    return errorResponse(405, "method-not-allowed", `Unsupported method: ${method}`);
  }
}
