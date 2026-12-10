import { isDirEntry, type Entry } from "../api/dufsClient";
import { getExtension } from "../lib/format";

export type PreviewCategory =
  | "directory"
  | "markdown"
  | "json"
  | "jsonl"
  | "csv"
  | "code"
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "binary"
  | "unknown";

export const EDITABLE_MAX_BYTES = 4 * 1024 * 1024; // 4 MiB (matches dufs EDITABLE_TEXT_MAX_SIZE)

const MARKDOWN_EXTS = new Set(["md", "markdown", "mdx"]);
const JSON_EXTS = new Set(["json", "jsonc"]);
const JSONL_EXTS = new Set(["jsonl", "ndjson"]);
const CSV_EXTS = new Set(["csv", "tsv"]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "m4v", "ogv"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "m4a", "flac", "aac", "opus"]);
const PDF_EXTS = new Set(["pdf"]);

const BINARY_EXTS = new Set([
  "zip",
  "tar",
  "gz",
  "tgz",
  "bz2",
  "xz",
  "zst",
  "7z",
  "rar",
  "safetensors",
  "pt",
  "pth",
  "ckpt",
  "onnx",
  "bin",
  "exe",
  "dll",
  "so",
  "dylib",
  "a",
  "o",
  "wasm",
  "woff",
  "woff2",
  "ttf",
  "otf",
  "eot",
  "db",
  "sqlite",
  "sqlite3",
  "parquet",
  "arrow",
  "npy",
  "npz",
  "h5",
  "hdf5",
  "jar",
  "class",
  "pyc",
  "iso",
  "dmg",
]);

const EXT_TO_LANG: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  pyi: "python",
  rs: "rust",
  go: "go",
  java: "java",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  cs: "csharp",
  rb: "ruby",
  php: "php",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  fish: "bash",
  ps1: "powershell",
  sql: "sql",
  yaml: "yaml",
  yml: "yaml",
  toml: "ini",
  ini: "ini",
  conf: "ini",
  cfg: "ini",
  env: "bash",
  xml: "xml",
  html: "xml",
  htm: "xml",
  css: "css",
  scss: "scss",
  less: "less",
  lua: "lua",
  r: "r",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  dart: "dart",
  diff: "diff",
  patch: "diff",
  dockerfile: "dockerfile",
  makefile: "makefile",
  nix: "nix",
  txt: "plaintext",
  log: "accesslog",
  out: "plaintext",
  err: "plaintext",
  lock: "plaintext",
  gitignore: "plaintext",
  editorconfig: "ini",
};

const TEXT_BASENAMES: Record<string, string> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
  gnumakefile: "makefile",
  readme: "plaintext",
  license: "plaintext",
  licence: "plaintext",
  copying: "plaintext",
  authors: "plaintext",
  changelog: "plaintext",
  procfile: "yaml",
  ".gitignore": "plaintext",
  ".gitattributes": "plaintext",
  ".dockerignore": "plaintext",
  ".editorconfig": "ini",
  ".env": "bash",
  ".bashrc": "bash",
  ".zshrc": "bash",
  ".profile": "bash",
};

export function getBasename(name: string): string {
  const parts = name.split("/");
  return parts[parts.length - 1] ?? name;
}

export function getHighlightLanguage(filename: string): string | undefined {
  const base = getBasename(filename).toLowerCase();
  if (TEXT_BASENAMES[base]) return TEXT_BASENAMES[base];
  const ext = getExtension(base);
  if (!ext) return undefined;
  if (ext === "md" || ext === "markdown" || ext === "mdx") return "markdown";
  if (ext === "json" || ext === "jsonc" || ext === "jsonl" || ext === "ndjson") return "json";
  return EXT_TO_LANG[ext];
}

export function classifyEntryPreview(entry: Pick<Entry, "path_type" | "name">): PreviewCategory {
  if (isDirEntry(entry)) return "directory";
  const base = getBasename(entry.name).toLowerCase();
  const ext = getExtension(base);
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (JSON_EXTS.has(ext)) return "json";
  if (JSONL_EXTS.has(ext)) return "jsonl";
  if (CSV_EXTS.has(ext)) return "csv";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  if (PDF_EXTS.has(ext)) return "pdf";
  if (BINARY_EXTS.has(ext)) return "binary";
  if (EXT_TO_LANG[ext] || TEXT_BASENAMES[base]) return "code";
  return "unknown";
}

export function isTextSliceCategory(category: PreviewCategory): boolean {
  return (
    category === "markdown" ||
    category === "json" ||
    category === "jsonl" ||
    category === "csv" ||
    category === "code"
  );
}

export function isStructuredCategory(category: PreviewCategory): boolean {
  return category === "markdown" || category === "json" || category === "jsonl" || category === "csv";
}

export function isEditableCandidate(
  entry: Pick<Entry, "path_type" | "name" | "size" | "allow_upload" | "allow_delete">,
  probedIsText = false,
): boolean {
  if (isDirEntry(entry)) return false;
  if (entry.size > EDITABLE_MAX_BYTES) return false;
  if (!entry.allow_upload || (!entry.allow_delete && entry.size > 0)) return false;
  const cat = classifyEntryPreview(entry);
  if (cat === "image" || cat === "video" || cat === "audio" || cat === "pdf" || cat === "binary") {
    return false;
  }
  if (cat === "unknown") return probedIsText;
  return true;
}

export function parseCsvRows(text: string, delimiter: "," | "\t", maxRows = 500): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
      if (rows.length >= maxRows) return rows;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (rows.length >= maxRows) return rows;
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

export function formatPrettyJson(text: string): { formatted: string; valid: boolean } {
  try {
    const parsed = JSON.parse(text);
    return { formatted: JSON.stringify(parsed, null, 2), valid: true };
  } catch {
    return { formatted: text, valid: false };
  }
}

export interface JsonlRow {
  line: number;
  value: unknown;
  raw: string;
  error: boolean;
}

export function parseJsonlRecords(
  text: string,
  partialStart = false,
  partialEnd = false,
  maxRows = 250,
): { rows: JsonlRow[] } {
  const lines = text.split(/\r?\n/);
  const rows: JsonlRow[] = [];
  for (let i = 0; i < lines.length && rows.length < maxRows; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    const isBoundaryPartial = (i === 0 && partialStart) || (i === lines.length - 1 && partialEnd);
    try {
      const value = JSON.parse(raw);
      rows.push({ line: i + 1, value, raw, error: false });
    } catch {
      rows.push({ line: i + 1, value: isBoundaryPartial ? "(partial slice line)" : raw, raw, error: true });
    }
  }
  return { rows };
}
