import { decodeBytesWithFallback, type DufsClient, type Entry } from "../api/dufsClient";

export const SLICE_BYTES = 65_536; // 64 KiB
export const IMAGE_EAGER_MAX_BYTES = 10 * 1024 * 1024; // 10 MiB

export type SliceDisplayMode = "full" | "head" | "tail";

export interface LoadedSlice {
  mode: SliceDisplayMode;
  text: string;
  bytes: Uint8Array;
  charset: string;
  start: number;
  end: number;
  totalSize: number;
  isBinary: boolean;
  partialStart: boolean;
  partialEnd: boolean;
}

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const merged = new Uint8Array(left.length + right.length);
  merged.set(left, 0);
  merged.set(right, left.length);
  return merged;
}

export class PreviewEngine {
  private readonly client: DufsClient;
  private activeSliceAbort: AbortController | null = null;
  private hashCache = new Map<string, string>();
  stickyLogTail = false;

  constructor(client: DufsClient) {
    this.client = client;
  }

  abortActive(): void {
    this.activeSliceAbort?.abort();
    this.activeSliceAbort = null;
  }

  private buildSlice(
    bytes: Uint8Array,
    charset: string,
    start: number,
    end: number,
    totalSize: number,
    isBinary: boolean,
    anchorMode: "head" | "tail",
  ): LoadedSlice {
    const coversWhole = start === 0 && end >= totalSize - 1;
    return {
      mode: coversWhole ? "full" : anchorMode,
      text: isBinary ? "" : decodeBytesWithFallback(bytes, charset),
      bytes,
      charset,
      start,
      end,
      totalSize,
      isBinary,
      partialStart: start > 0,
      partialEnd: end < totalSize - 1,
    };
  }

  async loadInitialSlice(
    entryPath: string,
    entry: Pick<Entry, "size">,
    requestedMode: "head" | "tail" = "head",
  ): Promise<LoadedSlice> {
    this.abortActive();
    const ac = new AbortController();
    this.activeSliceAbort = ac;

    if (entry.size === 0) {
      return {
        mode: "full",
        text: "",
        bytes: new Uint8Array(0),
        charset: "utf-8",
        start: 0,
        end: 0,
        totalSize: 0,
        isBinary: false,
        partialStart: false,
        partialEnd: false,
      };
    }

    const effectiveMode = entry.size <= SLICE_BYTES ? "head" : requestedMode;
    const res = await this.client.fetchPreviewSlice(entryPath, {
      mode: effectiveMode,
      length: SLICE_BYTES,
      totalSize: entry.size,
      signal: ac.signal,
    });

    const totalSize = res.totalSize ?? entry.size;
    return this.buildSlice(res.bytes, res.charset, res.start, res.end, totalSize, res.isBinary, effectiveMode);
  }

  async loadMore(
    entryPath: string,
    entry: Pick<Entry, "size">,
    current: LoadedSlice,
  ): Promise<LoadedSlice> {
    if (current.mode === "full") return current;
    const total = current.totalSize || entry.size;
    const prepend = current.mode === "tail" && current.start > 0;
    if (!prepend && current.end >= total - 1) return current;

    this.abortActive();
    const ac = new AbortController();
    this.activeSliceAbort = ac;

    const rangeStart = prepend ? Math.max(0, current.start - SLICE_BYTES) : current.end + 1;
    const rangeLength = prepend ? current.start - rangeStart : SLICE_BYTES;
    const res = await this.client.fetchPreviewSlice(entryPath, {
      mode: "range",
      start: rangeStart,
      length: rangeLength,
      totalSize: total,
      signal: ac.signal,
    });

    const mergedBytes = prepend ? concatBytes(res.bytes, current.bytes) : concatBytes(current.bytes, res.bytes);
    const mergedStart = prepend ? res.start : current.start;
    const mergedEnd = prepend ? current.end : res.end;
    const isBinary = current.isBinary || res.isBinary;
    return this.buildSlice(
      mergedBytes,
      current.charset || res.charset,
      mergedStart,
      mergedEnd,
      total,
      isBinary,
      current.mode,
    );
  }

  async computeHash(entryPath: string, entry: Pick<Entry, "mtime" | "size">, signal?: AbortSignal): Promise<string> {
    const key = `${entryPath}:${entry.mtime}:${entry.size}`;
    const cached = this.hashCache.get(key);
    if (cached) return cached;
    const digest = await this.client.computeSha256(entryPath, signal);
    this.hashCache.set(key, digest);
    return digest;
  }

  invalidateHash(entryPath: string): void {
    for (const k of this.hashCache.keys()) {
      if (k.startsWith(`${entryPath}:`)) {
        this.hashCache.delete(k);
      }
    }
  }
}
