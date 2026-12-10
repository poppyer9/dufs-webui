import {
  DufsApiError,
  DufsClient,
  buildAbsolutePathUrl,
  formatDufsErrorMessage,
  isDirEntry,
  joinDirAndName,
  normalizeDirPath,
  type DirectoryData,
  type Entry,
} from "../api/dufsClient";
import type { ConflictAction, ConflictDecision, ConflictPrompt } from "../operations/ConflictResolver";
import { canOverwriteTarget, ensureAuthForWrite, resolveKeepBothName } from "../operations/fileOps";

export type TransferStatus = "queued" | "uploading" | "paused" | "completed" | "failed" | "cancelled";

export interface TransferAttempt {
  abort: () => void;
  promise: Promise<{ status: number; errorCode: string | null; statusText: string }>;
}

export interface TransferTransport {
  head(url: string): Promise<{ status: number; contentLength: number | null }>;
  upload(opts: {
    method: "PUT" | "PATCH";
    url: string;
    headers?: Record<string, string>;
    body: Blob;
    onProgress: (loadedBytes: number, totalBytes: number) => void;
  }): TransferAttempt;
}

export class BrowserTransferTransport implements TransferTransport {
  async head(url: string): Promise<{ status: number; contentLength: number | null }> {
    const res = await fetch(url, { method: "HEAD", cache: "no-store" });
    const rawLen = res.headers.get("content-length");
    const parsed = rawLen !== null ? Number(rawLen) : NaN;
    return {
      status: res.status,
      contentLength: Number.isFinite(parsed) ? parsed : null,
    };
  }

  upload(opts: {
    method: "PUT" | "PATCH";
    url: string;
    headers?: Record<string, string>;
    body: Blob;
    onProgress: (loadedBytes: number, totalBytes: number) => void;
  }): TransferAttempt {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const promise = new Promise<{ status: number; errorCode: string | null; statusText: string }>((resolve, reject) => {
      xhr.upload.addEventListener("progress", (ev) => {
        if (ev.lengthComputable) {
          opts.onProgress(ev.loaded, ev.total);
        }
      });
      xhr.addEventListener("load", () => {
        if (settled) return;
        settled = true;
        resolve({
          status: xhr.status,
          errorCode: xhr.getResponseHeader("x-dufs-error-code"),
          statusText: xhr.statusText,
        });
      });
      xhr.addEventListener("error", () => {
        if (settled) return;
        settled = true;
        reject(new Error("Network error during upload"));
      });
      xhr.addEventListener("abort", () => {
        if (settled) return;
        settled = true;
        reject(new DOMException("Upload aborted", "AbortError"));
      });

      xhr.open(opts.method, opts.url, true);
      if (opts.headers) {
        for (const [k, v] of Object.entries(opts.headers)) {
          xhr.setRequestHeader(k, v);
        }
      }
      xhr.send(opts.body);
    });

    return {
      abort: () => xhr.abort(),
      promise,
    };
  }
}

/**
 * Curl-style 6-record / 1s-interval (5-second window) smoothed speed meter.
 */
export class SpeedMeter {
  private readonly records = 6;
  private count = 1;
  private amounts = [0, 0, 0, 0, 0, 0];
  private times = [0, 0, 0, 0, 0, 0];
  speedBytesPerSec = 0;

  reset(): void {
    this.count = 1;
    this.amounts.fill(0);
    this.times.fill(0);
    this.speedBytesPerSec = 0;
  }

  record(elapsedMs: number, bytesTransferred: number): number {
    const iNext = this.count % this.records;
    let iLatest = iNext > 0 ? iNext - 1 : this.records - 1;
    if (elapsedMs - this.times[iLatest] < 1000) {
      return this.speedBytesPerSec;
    }
    this.count++;
    iLatest = iNext;
    this.amounts[iLatest] = bytesTransferred;
    this.times[iLatest] = elapsedMs;
    const iOldest = this.count < this.records ? 0 : (iLatest + 1) % this.records;
    const duration = this.times[iLatest] - this.times[iOldest];
    const delta = this.amounts[iLatest] - this.amounts[iOldest];
    this.speedBytesPerSec = duration > 0 ? (delta / duration) * 1000 : 0;
    return this.speedBytesPerSec;
  }
}

export interface EnqueueTransferItem {
  file: File;
  destDir: string;
  relativePath: string;
}

export interface TransferItemSnapshot {
  id: string;
  name: string;
  relativePath: string;
  destDir: string;
  url: string;
  status: TransferStatus;
  totalBytes: number;
  uploadedBytes: number;
  uploadOffset: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  error: string | null;
}

export interface TransferQueueSnapshot {
  items: TransferItemSnapshot[];
  activeCount: number;
  queuedCount: number;
  activeAndQueuedCount: number;
  completedCount: number;
  failedCount: number;
  totalSpeedBytesPerSec: number;
  overallEtaSeconds: number | null;
}

interface InternalTransferItem {
  id: string;
  file: File;
  name: string;
  relativePath: string;
  destDir: string;
  url: string;
  status: TransferStatus;
  totalBytes: number;
  uploadedBytes: number;
  uploadOffset: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  error: string | null;
  meter: SpeedMeter;
  startTimeMs: number;
  attempt: TransferAttempt | null;
  stopIntent: "pause" | "cancel" | null;
}

export interface TransferQueueOptions {
  transport?: TransferTransport;
  concurrency?: number;
  now?: () => number;
  onDirectorySettled?: (destDir: string) => void;
}

export class TransferQueue {
  private readonly client: DufsClient;
  private readonly transport: TransferTransport;
  private readonly concurrency: number;
  private readonly now: () => number;
  private readonly onDirectorySettled?: (destDir: string) => void;
  private readonly items: InternalTransferItem[] = [];
  private readonly listeners = new Set<() => void>();
  private seq = 0;
  private activeCount = 0;
  private cachedSnapshot: TransferQueueSnapshot | null = null;

  constructor(client: DufsClient, options?: TransferQueueOptions) {
    this.client = client;
    this.transport = options?.transport ?? new BrowserTransferTransport();
    this.concurrency = Math.max(1, options?.concurrency ?? 2);
    this.now = options?.now ?? (() => Date.now());
    this.onDirectorySettled = options?.onDirectorySettled;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    this.cachedSnapshot = null;
    for (const listener of this.listeners) {
      listener();
    }
  }

  getSnapshot = (): TransferQueueSnapshot => {
    if (this.cachedSnapshot) return this.cachedSnapshot;

    let activeCount = 0;
    let queuedCount = 0;
    let completedCount = 0;
    let failedCount = 0;
    let totalSpeed = 0;
    let remainingBytes = 0;

    const items: TransferItemSnapshot[] = this.items.map((it) => {
      if (it.status === "uploading") {
        activeCount++;
        totalSpeed += it.speedBytesPerSec;
        remainingBytes += Math.max(0, it.totalBytes - it.uploadedBytes);
      } else if (it.status === "queued") {
        queuedCount++;
        remainingBytes += Math.max(0, it.totalBytes - it.uploadedBytes);
      } else if (it.status === "completed") {
        completedCount++;
      } else if (it.status === "failed") {
        failedCount++;
      }

      return {
        id: it.id,
        name: it.name,
        relativePath: it.relativePath,
        destDir: it.destDir,
        url: it.url,
        status: it.status,
        totalBytes: it.totalBytes,
        uploadedBytes: it.uploadedBytes,
        uploadOffset: it.uploadOffset,
        speedBytesPerSec: it.speedBytesPerSec,
        etaSeconds: it.etaSeconds,
        error: it.error,
      };
    });

    const overallEtaSeconds =
      totalSpeed > 0 && remainingBytes > 0 ? Math.ceil(remainingBytes / totalSpeed) : null;

    this.cachedSnapshot = {
      items,
      activeCount,
      queuedCount,
      activeAndQueuedCount: activeCount + queuedCount,
      completedCount,
      failedCount,
      totalSpeedBytesPerSec: totalSpeed,
      overallEtaSeconds,
    };
    return this.cachedSnapshot;
  };

  enqueue(entries: readonly EnqueueTransferItem[]): string[] {
    const ids: string[] = [];
    for (const entry of entries) {
      const destDir = normalizeDirPath(entry.destDir);
      const cleanRel = entry.relativePath.replace(/^\/+/, "");
      const targetPath = joinDirAndName(destDir, cleanRel);
      const url = buildAbsolutePathUrl(this.client.uriPrefix, targetPath, false);
      const id = `tx-${++this.seq}`;
      ids.push(id);
      this.items.push({
        id,
        file: entry.file,
        name: entry.file.name,
        relativePath: cleanRel,
        destDir,
        url,
        status: "queued",
        totalBytes: entry.file.size,
        uploadedBytes: 0,
        uploadOffset: 0,
        speedBytesPerSec: 0,
        etaSeconds: null,
        error: null,
        meter: new SpeedMeter(),
        startTimeMs: 0,
        attempt: null,
        stopIntent: null,
      });
    }
    this.emit();
    this.pump();
    return ids;
  }

  pause(id: string): void {
    const item = this.items.find((it) => it.id === id);
    if (!item) return;
    if (item.status === "queued") {
      item.status = "paused";
      item.speedBytesPerSec = 0;
      item.etaSeconds = null;
      this.emit();
      return;
    }
    if (item.status === "uploading") {
      item.stopIntent = "pause";
      item.attempt?.abort();
    }
  }

  cancel(id: string): void {
    const item = this.items.find((it) => it.id === id);
    if (!item) return;
    if (item.status === "uploading") {
      item.stopIntent = "cancel";
      item.attempt?.abort();
      return;
    }
    if (item.status === "queued" || item.status === "paused" || item.status === "failed") {
      item.status = "cancelled";
      item.speedBytesPerSec = 0;
      item.etaSeconds = null;
      this.emit();
    }
  }

  async retry(id: string): Promise<void> {
    const item = this.items.find((it) => it.id === id);
    if (!item) return;
    if (item.status !== "failed" && item.status !== "paused") return;

    item.error = null;
    try {
      const head = await this.transport.head(item.url);
      if (
        head.status === 200 &&
        head.contentLength !== null &&
        head.contentLength > 0 &&
        head.contentLength < item.totalBytes
      ) {
        item.uploadOffset = head.contentLength;
        item.uploadedBytes = head.contentLength;
      } else {
        item.uploadOffset = 0;
        item.uploadedBytes = 0;
      }
    } catch {
      item.uploadOffset = 0;
      item.uploadedBytes = 0;
    }

    item.status = "queued";
    this.emit();
    this.pump();
  }

  clearFinished(): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const st = this.items[i].status;
      if (st === "completed" || st === "cancelled") {
        this.items.splice(i, 1);
      }
    }
    this.emit();
  }

  private pump(): void {
    while (this.activeCount < this.concurrency) {
      const next = this.items.find((it) => it.status === "queued");
      if (!next) break;
      this.startItem(next);
    }
  }

  private startItem(item: InternalTransferItem): void {
    this.activeCount++;
    item.status = "uploading";
    item.stopIntent = null;
    item.error = null;
    item.meter.reset();
    item.startTimeMs = this.now();

    const usePatch = item.uploadOffset > 0 && item.uploadOffset < item.totalBytes;
    const method: "PUT" | "PATCH" = usePatch ? "PATCH" : "PUT";
    const body = usePatch ? item.file.slice(item.uploadOffset) : item.file;
    const headers = usePatch ? { "X-Update-Range": "append" } : undefined;

    const attempt = this.transport.upload({
      method,
      url: item.url,
      headers,
      body,
      onProgress: (loadedBytes) => {
        if (item.status !== "uploading") return;
        const elapsed = Math.max(0, this.now() - item.startTimeMs);
        const speed = item.meter.record(elapsed, loadedBytes);
        item.uploadedBytes = Math.min(item.totalBytes, item.uploadOffset + loadedBytes);
        item.speedBytesPerSec = speed;
        const remaining = Math.max(0, item.totalBytes - item.uploadedBytes);
        item.etaSeconds = speed > 0 ? Math.ceil(remaining / speed) : null;
        this.emit();
      },
    });
    item.attempt = attempt;
    this.emit();

    attempt.promise
      .then((res) => {
        item.attempt = null;
        this.activeCount = Math.max(0, this.activeCount - 1);
        if (res.status >= 200 && res.status < 300) {
          item.status = "completed";
          item.uploadedBytes = item.totalBytes;
          item.speedBytesPerSec = 0;
          item.etaSeconds = 0;
          this.emit();
          this.onDirectorySettled?.(item.destDir);
        } else {
          const err = new DufsApiError(res.status, res.errorCode, res.statusText || `HTTP ${res.status}`);
          item.status = "failed";
          item.error = formatDufsErrorMessage(err);
          item.speedBytesPerSec = 0;
          item.etaSeconds = null;
          this.emit();
        }
        this.pump();
      })
      .catch((err: unknown) => {
        item.attempt = null;
        this.activeCount = Math.max(0, this.activeCount - 1);
        if (item.stopIntent === "pause") {
          item.status = "paused";
          item.error = null;
        } else if (item.stopIntent === "cancel") {
          item.status = "cancelled";
          item.error = null;
        } else {
          item.status = "failed";
          item.error = formatDufsErrorMessage(err);
        }
        item.stopIntent = null;
        item.speedBytesPerSec = 0;
        item.etaSeconds = null;
        this.emit();
        this.pump();
      });
  }
}

export interface UploadFileInput {
  file: File;
  relativePath: string;
}

export interface PreparedUploadPlan {
  files: Array<{ file: File; relativePath: string }>;
  emptyDirs: string[];
  skippedCount: number;
}

function replaceTopLevelSegment(relPath: string, nextTopName: string): string {
  const clean = relPath.replace(/^\/+/, "");
  const slash = clean.indexOf("/");
  if (slash === -1) return nextTopName;
  return `${nextTopName}${clean.slice(slash)}`;
}

export async function prepareUploadPlan(opts: {
  client: DufsClient;
  destDir: string;
  files: readonly UploadFileInput[];
  emptyDirs?: readonly string[];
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
  }

  const existingByName = new Map<string, Entry>();
  const existingNames = new Set<string>();
  for (const item of destListing?.paths ?? []) {
    existingByName.set(item.name, item);
    existingNames.add(item.name);
  }

  // Group items by top-level basename inside destDir
  const topNamesOrder: string[] = [];
  const topIsDir = new Map<string, boolean>();
  const registerTop = (relPath: string, hasSubPath: boolean) => {
    const clean = relPath.replace(/^\/+/, "");
    const slash = clean.indexOf("/");
    const top = slash === -1 ? clean : clean.slice(0, slash);
    if (!top) return;
    if (!topIsDir.has(top)) {
      topNamesOrder.push(top);
      topIsDir.set(top, hasSubPath || slash !== -1);
    } else if (hasSubPath || slash !== -1) {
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
    if (existingTarget) {
      const existingIsDir = isDirEntry(existingTarget);
      if (existingIsDir !== isTopDir) {
        await opts.client.deleteEntry(joinDirAndName(destDir, topName), existingIsDir);
      }
    }
    decisionByTop.set(topName, { action: "overwrite", targetTopName: topName });
  }

  const outFiles: Array<{ file: File; relativePath: string }> = [];
  for (const f of opts.files) {
    const clean = f.relativePath.replace(/^\/+/, "");
    const slash = clean.indexOf("/");
    const top = slash === -1 ? clean : clean.slice(0, slash);
    const resolved = decisionByTop.get(top);
    if (resolved?.action === "skip") continue;
    const nextRel = resolved ? replaceTopLevelSegment(clean, resolved.targetTopName) : clean;
    outFiles.push({ file: f.file, relativePath: nextRel });
  }

  const outEmptyDirs: string[] = [];
  for (const d of opts.emptyDirs ?? []) {
    const clean = d.replace(/^\/+/, "");
    const slash = clean.indexOf("/");
    const top = slash === -1 ? clean : clean.slice(0, slash);
    const resolved = decisionByTop.get(top);
    if (resolved?.action === "skip") continue;
    const nextRel = resolved ? replaceTopLevelSegment(clean, resolved.targetTopName) : clean;
    outEmptyDirs.push(nextRel);
  }

  return { files: outFiles, emptyDirs: outEmptyDirs, skippedCount };
}
