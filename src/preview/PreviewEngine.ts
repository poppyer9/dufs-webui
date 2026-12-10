import type { DufsClient, Entry } from "../api/dufsClient";

export const SLICE_BYTES = 65_536; // 64 KiB
export const IMAGE_EAGER_MAX_BYTES = 10 * 1024 * 1024; // 10 MiB

export type SliceDisplayMode = "full" | "head" | "tail";

export interface LoadedSlice {
  mode: SliceDisplayMode;
  text: string;
  start: number;
  end: number;
  totalSize: number;
  isBinary: boolean;
  partialStart: boolean;
  partialEnd: boolean;
}

export class PreviewEngine {
  private readonly client: DufsClient;
  private activeSliceAbort: AbortController | null = null;
  private hashCache = new Map<string, string>();

  constructor(client: DufsClient) {
    this.client = client;
  }

  abortActive(): void {
    this.activeSliceAbort?.abort();
    this.activeSliceAbort = null;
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
    const coversWhole = res.start === 0 && res.end >= totalSize - 1;
    return {
      mode: coversWhole ? "full" : effectiveMode,
      text: res.text,
      start: res.start,
      end: res.end,
      totalSize,
      isBinary: res.isBinary,
      partialStart: res.start > 0,
      partialEnd: res.end < totalSize - 1,
    };
  }

  async loadMore(
    entryPath: string,
    entry: Pick<Entry, "size">,
    current: LoadedSlice,
  ): Promise<LoadedSlice> {
    if (current.mode === "full") return current;
    this.abortActive();
    const ac = new AbortController();
    this.activeSliceAbort = ac;

    const total = current.totalSize || entry.size;

    if (current.mode === "tail" && current.start > 0) {
      const nextStart = Math.max(0, current.start - SLICE_BYTES);
      const length = current.start - nextStart;
      const res = await this.client.fetchPreviewSlice(entryPath, {
        mode: "range",
        start: nextStart,
        length,
        totalSize: total,
        signal: ac.signal,
      });
      const mergedStart = res.start;
      const coversWhole = mergedStart === 0 && current.end >= total - 1;
      return {
        mode: coversWhole ? "full" : "tail",
        text: res.text + current.text,
        start: mergedStart,
        end: current.end,
        totalSize: total,
        isBinary: current.isBinary || res.isBinary,
        partialStart: mergedStart > 0,
        partialEnd: current.end < total - 1,
      };
    }

    if (current.end >= total - 1) return current;
    const nextStart = current.end + 1;
    const res = await this.client.fetchPreviewSlice(entryPath, {
      mode: "range",
      start: nextStart,
      length: SLICE_BYTES,
      totalSize: total,
      signal: ac.signal,
    });
    const mergedEnd = res.end;
    const coversWhole = current.start === 0 && mergedEnd >= total - 1;
    return {
      mode: coversWhole ? "full" : current.mode,
      text: current.text + res.text,
      start: current.start,
      end: mergedEnd,
      totalSize: total,
      isBinary: current.isBinary || res.isBinary,
      partialStart: current.start > 0,
      partialEnd: mergedEnd < total - 1,
    };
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
