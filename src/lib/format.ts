import { isDirEntry, normalizeUriPrefix, type Entry } from "../api/dufsClient";

export const DEFAULT_ROOT_LABEL = "Files";

export function resolveRootLabel(uriPrefix?: string | null): string {
  const override = (globalThis as { __DUFS_ROOT_LABEL__?: unknown }).__DUFS_ROOT_LABEL__;
  if (typeof override === "string" && override.trim().length > 0) {
    return override.trim();
  }
  const normalized = normalizeUriPrefix(uriPrefix);
  if (normalized !== "/") {
    const segs = normalized.split("/").filter(Boolean);
    const last = segs[segs.length - 1];
    if (last) {
      try {
        return decodeURIComponent(last);
      } catch {
        return last;
      }
    }
  }
  return DEFAULT_ROOT_LABEL;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB", "PB"];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  const fixed = value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2);
  return `${fixed} ${units[idx]}`;
}

export function formatEntrySize(entry: Pick<Entry, "path_type" | "size">): string {
  if (isDirEntry(entry)) {
    if (entry.size >= 1000) return "1000+ items";
    return entry.size === 1 ? "1 item" : `${entry.size} items`;
  }
  return formatBytes(entry.size);
}

export function formatTimestamp(epochMs: number): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return "—";
  const d = new Date(epochMs);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function getExtension(name: string): string {
  const base = name.split("/").pop() ?? name;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function formatEntryKind(entry: Pick<Entry, "path_type" | "name">): string {
  if (entry.path_type === "Dir") return "Folder";
  if (entry.path_type === "SymlinkDir") return "Symlink Folder";
  const ext = getExtension(entry.name);
  if (entry.path_type === "SymlinkFile") return ext ? `${ext} link` : "Symlink";
  return ext || "file";
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"]);

export function isImageFile(entry: Pick<Entry, "path_type" | "name">): boolean {
  if (isDirEntry(entry)) return false;
  return IMAGE_EXTS.has(getExtension(entry.name));
}

export function countTextLines(text: string): number {
  if (!text) return 1;
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

export function formatAccessLabel(perms: { allow_upload: boolean; allow_delete: boolean }): string {
  if (perms.allow_upload && perms.allow_delete) return "read-write";
  if (perms.allow_upload) return "append-only";
  return "read-only";
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.round(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
