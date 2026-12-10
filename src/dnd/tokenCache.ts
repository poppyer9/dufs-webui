import { DufsClient, isDirEntry, joinDirAndName, normalizeDirPath, type Entry } from "../api/dufsClient";

interface CachedToken {
  token: string;
  expiresAt: number;
}

export interface TokenCacheOptions {
  debounceMs?: number;
  ttlMs?: number;
  maxPrefetch?: number;
  now?: () => number;
}

export class TokenCache {
  private readonly client: DufsClient;
  private readonly debounceMs: number;
  private readonly ttlMs: number;
  private readonly maxPrefetch: number;
  private readonly now: () => number;
  private readonly cache = new Map<string, CachedToken>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflightAbort: AbortController | null = null;

  constructor(client: DufsClient, options?: TokenCacheOptions) {
    this.client = client;
    this.debounceMs = options?.debounceMs ?? 100;
    this.ttlMs = options?.ttlMs ?? 60_000;
    this.maxPrefetch = options?.maxPrefetch ?? 25;
    this.now = options?.now ?? (() => Date.now());
  }

  private keyFor(entryPath: string, isDir: boolean): string {
    return `${isDir ? "d" : "f"}:${normalizeDirPath(entryPath)}`;
  }

  getCachedToken(entryPath: string, isDir: boolean): string | null {
    const key = this.keyFor(entryPath, isDir);
    const hit = this.cache.get(key);
    if (!hit) return null;
    if (this.now() >= hit.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return hit.token;
  }

  schedulePrefetch(
    dirHref: string,
    entries: readonly Entry[],
    authState: { auth: boolean; user: string | null },
  ): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!authState.auth || !authState.user || entries.length === 0) {
      return;
    }

    const targets = entries.slice(0, this.maxPrefetch);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.prefetchNow(dirHref, targets);
    }, this.debounceMs);
  }

  private async prefetchNow(dirHref: string, entries: readonly Entry[]): Promise<void> {
    this.inflightAbort?.abort();
    const ac = new AbortController();
    this.inflightAbort = ac;

    for (const entry of entries) {
      if (ac.signal.aborted) return;
      const isDir = isDirEntry(entry);
      const entryPath = joinDirAndName(dirHref, entry.name);
      if (this.getCachedToken(entryPath, isDir)) continue;
      try {
        const token = await this.client.mintShareToken(entryPath, isDir, ac.signal);
        if (ac.signal.aborted || !token) return;
        this.cache.set(this.keyFor(entryPath, isDir), {
          token,
          expiresAt: this.now() + this.ttlMs,
        });
      } catch {
        // Silent best-effort pre-mint; drag-out still falls back to plain URL
      }
    }
  }

  invalidate(entryPath?: string, isDir?: boolean): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.inflightAbort?.abort();
    this.inflightAbort = null;
    if (entryPath === undefined) {
      this.cache.clear();
      return;
    }
    if (isDir !== undefined) {
      this.cache.delete(this.keyFor(entryPath, isDir));
    } else {
      this.cache.delete(this.keyFor(entryPath, false));
      this.cache.delete(this.keyFor(entryPath, true));
    }
  }

  dispose(): void {
    this.invalidate();
  }
}
