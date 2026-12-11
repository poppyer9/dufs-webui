import { DufsClient, isDirEntry, joinDirAndName, type Entry } from "../api/dufsClient";

function formatSignedUrl(
  relUrl: string,
  isDir: boolean,
  token: string,
  origin: string = typeof window !== "undefined" ? window.location.origin : "",
): string {
  const query = isDir ? `?zip&token=${encodeURIComponent(token)}` : `?token=${encodeURIComponent(token)}`;
  return `${origin}${relUrl}${query}`;
}

export function buildSignedEntryUrl(
  client: DufsClient,
  dirHref: string,
  entry: Pick<Entry, "path_type" | "name">,
  token: string,
  origin?: string,
): string {
  const isDir = isDirEntry(entry);
  return formatSignedUrl(client.entryUrl(dirHref, entry.name, isDir), isDir, token, origin);
}

export async function mintSignedDirLink(
  client: DufsClient,
  dirPath: string,
  origin?: string,
): Promise<string> {
  const token = await client.mintShareToken(dirPath, true);
  return formatSignedUrl(client.dirUrl(dirPath), true, token, origin);
}

export async function mintSignedEntryLink(
  client: DufsClient,
  dirHref: string,
  entry: Pick<Entry, "path_type" | "name">,
  origin?: string,
): Promise<string> {
  const isDir = isDirEntry(entry);
  const entryPath = joinDirAndName(dirHref, entry.name);
  const token = await client.mintShareToken(entryPath, isDir);
  return buildSignedEntryUrl(client, dirHref, entry, token, origin);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below when Clipboard API is denied in headless/unfocused frames
  }
  try {
    if (typeof document !== "undefined") {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    }
  } catch {
    // Ignore
  }
  return false;
}
