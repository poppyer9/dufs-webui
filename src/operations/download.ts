import {
  DufsClient,
  isDirEntry,
  joinDirAndName,
  splitParentAndName,
  type Entry,
} from "../api/dufsClient";

export interface DownloadTarget {
  url: string;
  filename: string;
  isDir: boolean;
}

export function buildDownloadTargets(
  client: DufsClient,
  dirHref: string,
  entries: readonly Entry[],
  allowArchive: boolean,
): DownloadTarget[] {
  const targets: DownloadTarget[] = [];
  for (const entry of entries) {
    const isDir = isDirEntry(entry);
    if (isDir && !allowArchive) continue;
    const baseUrl = client.entryUrl(dirHref, entry.name, isDir);
    const { name: baseName } = splitParentAndName(joinDirAndName(dirHref, entry.name));
    targets.push({
      url: isDir ? `${baseUrl}?zip` : baseUrl,
      filename: isDir ? `${baseName || "archive"}.zip` : baseName,
      isDir,
    });
  }
  return targets;
}

export function triggerNativeDownloads(targets: readonly DownloadTarget[]): void {
  for (const target of targets) {
    const anchor = document.createElement("a");
    anchor.href = target.url;
    anchor.download = target.filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }
}
