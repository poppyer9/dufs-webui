import {
  File,
  FileArchive,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  Link2,
} from "lucide-react";
import { isDirEntry, isSymlinkEntry, type Entry } from "../api/dufsClient";
import { getExtension, isImageFile } from "../lib/format";

const CODE_EXTS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rs", "go", "java", "c", "cpp", "h", "hpp",
  "sh", "bash", "zsh", "yaml", "yml", "toml", "json", "jsonl", "css", "html", "sql",
]);
const ARCHIVE_EXTS = new Set(["zip", "tar", "gz", "tgz", "bz2", "xz", "zst", "7z", "rar"]);
const DATA_EXTS = new Set(["csv", "tsv", "parquet", "jsonl"]);

export function EntryIcon({ entry, size = 15 }: { entry: Pick<Entry, "path_type" | "name">; size?: number }) {
  const isDir = isDirEntry(entry);
  const isLink = isSymlinkEntry(entry);
  const ext = getExtension(entry.name);

  let icon;
  if (isDir) {
    icon = <Folder size={size} color="var(--accent-folder)" />;
  } else if (isImageFile(entry)) {
    icon = <FileImage size={size} color="var(--accent-green)" />;
  } else if (DATA_EXTS.has(ext)) {
    icon = <FileSpreadsheet size={size} color="var(--accent-amber)" />;
  } else if (ARCHIVE_EXTS.has(ext)) {
    icon = <FileArchive size={size} color="var(--ink-secondary)" />;
  } else if (CODE_EXTS.has(ext)) {
    icon = <FileCode2 size={size} color="var(--accent-blue)" />;
  } else if (ext === "md" || ext === "txt" || ext === "log" || ext === "pdf") {
    icon = <FileText size={size} color="var(--ink-secondary)" />;
  } else {
    icon = <File size={size} color="var(--ink-secondary)" />;
  }

  if (!isLink) {
    return <span style={{ display: "inline-flex", alignItems: "center", flexShrink: 0 }}>{icon}</span>;
  }

  return (
    <span style={{ position: "relative", display: "inline-flex", alignItems: "center", flexShrink: 0 }}>
      {icon}
      <Link2
        size={Math.max(9, Math.round(size * 0.56))}
        color="var(--accent-purple)"
        style={{
          position: "absolute",
          right: -3,
          bottom: -2,
          background: "var(--bg-canvas)",
          borderRadius: 2,
        }}
      />
    </span>
  );
}
