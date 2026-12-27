import { describe, expect, test } from "bun:test";
import { DufsApiError, DufsClient, type DufsTransport, type Entry } from "../../src/api/dufsClient";
import type { ConflictDecision, ConflictPrompt } from "../../src/operations/ConflictResolver";
import {
  executeBatchPaste,
  formatDeniedReason,
  getRenameSelectionRange,
  isSelfOrDescendantTarget,
  resolveKeepBothName,
} from "../../src/operations/fileOps";
import { buildContextMenuItems, buildDirectoryContextMenuItems } from "../../src/operations/ContextMenu";
import { buildDownloadTargets } from "../../src/operations/download";
import { resolveSearchHitReveal } from "../../src/search/searchUtils";
import { buildSignedEntryUrl, mintSignedDirLink, mintSignedEntryLink } from "../../src/auth/tokenLinks";
import { WorkbenchStore } from "../../src/state/workbenchStore";

function makeEntry(overrides: Partial<Entry>): Entry {
  return {
    path_type: "File",
    name: "file.txt",
    mtime: 1_765_300_000_000,
    size: 128,
    etag: '"abc"',
    allow_upload: true,
    allow_delete: true,
    readonly_descendant: false,
    ...overrides,
  };
}

describe("Slice 1: fileOps naming, stem selection, cycle checks, and batch paste planner", () => {
  test("resolveKeepBothName handles standard extensions, multi-part tarballs, dotfiles, and directories", () => {
    expect(resolveKeepBothName("report.pdf", new Set(["report.pdf"]))).toBe("report (1).pdf");
    expect(resolveKeepBothName("report.pdf", new Set(["report.pdf", "report (1).pdf"]))).toBe("report (2).pdf");
    expect(resolveKeepBothName("archive.tar.zst", new Set(["archive.tar.zst"]))).toBe("archive (1).tar.zst");
    expect(resolveKeepBothName("backup.tar.gz", new Set(["backup.tar.gz"]))).toBe("backup (1).tar.gz");
    expect(resolveKeepBothName(".env", new Set([".env"]))).toBe(".env (1)");
    expect(resolveKeepBothName("README", new Set(["README"]))).toBe("README (1)");
    expect(resolveKeepBothName("release.v1", new Set(["release.v1"]), true)).toBe("release.v1 (1)");
  });

  test("getRenameSelectionRange selects stem only for files and full name for dotfiles and directories", () => {
    expect(getRenameSelectionRange("report.pdf", false)).toEqual([0, 6]);
    expect(getRenameSelectionRange("archive.tar.zst", false)).toEqual([0, 7]);
    expect(getRenameSelectionRange(".gitignore", false)).toEqual([0, 10]);
    expect(getRenameSelectionRange("README", false)).toEqual([0, 6]);
    expect(getRenameSelectionRange("release.v1", true)).toEqual([0, 10]);
  });

  test("isSelfOrDescendantTarget detects self and nested descendant without prefix false positives", () => {
    expect(isSelfOrDescendantTarget("/runs", "/runs")).toBe(true);
    expect(isSelfOrDescendantTarget("/runs", "/runs/2026/sub")).toBe(true);
    expect(isSelfOrDescendantTarget("/runs", "/runs-backup")).toBe(false);
    expect(isSelfOrDescendantTarget("/runs", "/")).toBe(false);
  });

  test("formatDeniedReason matches dufs permission explanations", () => {
    expect(formatDeniedReason(makeEntry({ readonly_descendant: true }), "delete")).toContain(
      "directory contains read-only entries",
    );
    expect(formatDeniedReason(makeEntry({ allow_upload: false, allow_delete: false }), "move")).toContain(
      "entry is read-only",
    );
    expect(formatDeniedReason(makeEntry({ allow_upload: false }), "edit")).toContain("file is read-only");
  });

  test("executeBatchPaste rejects copy-into-self before issuing any mutation", async () => {
    const calls: string[] = [];
    const transport: DufsTransport = {
      async request(url, init) {
        calls.push(`${init?.method ?? "GET"} ${url}`);
        return new Response("", { status: 200 });
      },
    };
    const client = new DufsClient({ transport });

    await expect(
      executeBatchPaste({
        client,
        mode: "copy",
        sourceDir: "/",
        entries: [makeEntry({ path_type: "Dir", name: "runs" })],
        destDir: "/runs/sub",
        resolveConflict: async () => ({ action: "skip", applyToAll: false }),
      }),
    ).rejects.toThrow(/itself or a subfolder/i);
    expect(calls).toEqual([]);
  });

  test("executeBatchPaste recursively copies nested directories via MKCOL + ?json + file COPY", async () => {
    const requests: Array<{ method: string; url: string; dest?: string; overwrite?: string }> = [];
    const listings: Record<string, unknown> = {
      "/dest/?json": {
        href: "/dest",
        kind: "Index",
        uri_prefix: "/",
        allow_upload: true,
        allow_delete: true,
        dir_exists: true,
        auth: false,
        user: null,
        paths: [],
      },
      "/src/tree/?json": {
        href: "/src/tree",
        kind: "Index",
        uri_prefix: "/",
        allow_upload: true,
        allow_delete: true,
        dir_exists: true,
        auth: false,
        user: null,
        paths: [
          { path_type: "Dir", name: "nested", mtime: 100, size: 1 },
          { path_type: "File", name: "root.txt", mtime: 100, size: 5 },
        ],
      },
      "/src/tree/nested/?json": {
        href: "/src/tree/nested",
        kind: "Index",
        uri_prefix: "/",
        allow_upload: true,
        allow_delete: true,
        dir_exists: true,
        auth: false,
        user: null,
        paths: [{ path_type: "File", name: "deep.log", mtime: 100, size: 12 }],
      },
    };

    const transport: DufsTransport = {
      async request(url, init) {
        const method = init?.method ?? "GET";
        const headers = new Headers(init?.headers);
        requests.push({
          method,
          url,
          dest: headers.get("Destination") ?? undefined,
          overwrite: headers.get("Overwrite") ?? undefined,
        });
        if (method === "GET" && listings[url]) {
          return new Response(JSON.stringify(listings[url]), { status: 200 });
        }
        if (method === "MKCOL") return new Response(null, { status: 201 });
        if (method === "COPY") return new Response(null, { status: 204 });
        return new Response("Not found", { status: 404 });
      },
    };

    const client = new DufsClient({ transport });
    const summary = await executeBatchPaste({
      client,
      mode: "copy",
      sourceDir: "/src",
      entries: [makeEntry({ path_type: "Dir", name: "tree" })],
      destDir: "/dest",
      resolveConflict: async () => ({ action: "skip", applyToAll: false }),
    });

    expect(summary.completed).toBe(1);
    expect(requests.some((r) => r.method === "COPY" && r.url.endsWith("/"))).toBe(false);
    expect(requests.filter((r) => r.method === "MKCOL").map((r) => r.url)).toEqual([
      "/dest/tree/",
      "/dest/tree/nested/",
    ]);
    expect(requests.filter((r) => r.method === "COPY")).toEqual([
      { method: "COPY", url: "/src/tree/root.txt", dest: "/dest/tree/root.txt", overwrite: "F" },
      { method: "COPY", url: "/src/tree/nested/deep.log", dest: "/dest/tree/nested/deep.log", overwrite: "F" },
    ]);
  });

  test("executeBatchPaste handles batch ConflictResolver (applyToAll, keep-both, disabled overwrite) and auth preflight", async () => {
    const prompts: ConflictPrompt[] = [];
    const requests: Array<{ method: string; url: string; dest?: string; overwrite?: string }> = [];

    const transport: DufsTransport = {
      async request(url, init) {
        const method = init?.method ?? "GET";
        const headers = new Headers(init?.headers);
        requests.push({
          method,
          url,
          dest: headers.get("Destination") ?? undefined,
          overwrite: headers.get("Overwrite") ?? undefined,
        });
        if (url === "/dest/?json") {
          return new Response(
            JSON.stringify({
              href: "/dest",
              kind: "Index",
              uri_prefix: "/",
              allow_upload: true,
              allow_delete: false, // append-only dest -> cannot overwrite!
              dir_exists: true,
              auth: true,
              user: null,
              paths: [
                { path_type: "File", name: "a.txt", mtime: 100, size: 10 },
                { path_type: "File", name: "b.txt", mtime: 100, size: 10 },
              ],
            }),
            { status: 200 },
          );
        }
        if (method === "CHECKAUTH") return new Response("", { status: 200 });
        if (method === "COPY") return new Response(null, { status: 204 });
        return new Response("", { status: 404 });
      },
    };

    const client = new DufsClient({ transport });
    const summary = await executeBatchPaste({
      client,
      mode: "copy",
      sourceDir: "/src",
      entries: [makeEntry({ name: "a.txt" }), makeEntry({ name: "b.txt" })],
      destDir: "/dest",
      resolveConflict: async (prompt): Promise<ConflictDecision> => {
        prompts.push(prompt);
        return { action: "keep-both", applyToAll: true };
      },
    });

    expect(prompts).toHaveLength(1);
    expect(prompts[0].canOverwrite).toBe(false);
    expect(prompts[0].remainingCount).toBe(2);
    expect(summary.completed).toBe(2);
    expect(requests.some((r) => r.method === "CHECKAUTH")).toBe(true);
    expect(requests.filter((r) => r.method === "COPY")).toEqual([
      { method: "COPY", url: "/src/a.txt", dest: "/dest/a%20(1).txt", overwrite: "F" },
      { method: "COPY", url: "/src/b.txt", dest: "/dest/b%20(1).txt", overwrite: "F" },
    ]);
  });

  test("executeBatchPaste surfaces 403 symlink MOVE restrictions as DufsApiError", async () => {
    const transport: DufsTransport = {
      async request(url, init) {
        if (url === "/dest/?json") {
          return new Response(
            JSON.stringify({
              href: "/dest",
              kind: "Index",
              uri_prefix: "/",
              allow_upload: true,
              allow_delete: true,
              dir_exists: true,
              auth: false,
              user: null,
              paths: [],
            }),
            { status: 200 },
          );
        }
        if (init?.method === "MOVE") {
          return new Response("Forbidden: cannot move symlinks when access rules are enabled", {
            status: 403,
            headers: { "x-dufs-error-code": "forbidden" },
          });
        }
        return new Response("", { status: 404 });
      },
    };

    const client = new DufsClient({ transport });
    await expect(
      executeBatchPaste({
        client,
        mode: "cut",
        sourceDir: "/src",
        entries: [makeEntry({ path_type: "SymlinkFile", name: "link.txt" })],
        destDir: "/dest",
        resolveConflict: async () => ({ action: "skip", applyToAll: false }),
      }),
    ).rejects.toThrow(DufsApiError);
  });
});

describe("Slice 2: ContextMenu permission guards and batch download targets", () => {
  test("buildContextMenuItems annotates disabled Delete/Rename/Cut with readonly_descendant and read-only reasons", () => {
    const baseDir = {
      href: "/",
      kind: "Index" as const,
      uri_prefix: "/sub/",
      allow_upload: true,
      allow_delete: true,
      allow_search: true,
      allow_archive: true,
      dir_exists: true,
      auth: true,
      user: "admin",
      paths: [],
    };

    const protectedDir = makeEntry({
      path_type: "Dir",
      name: "protected",
      allow_upload: true,
      allow_delete: true,
      readonly_descendant: true,
    });
    const protectedItems = buildContextMenuItems({
      directory: baseDir,
      selectedEntries: [protectedDir],
      hasClipboard: false,
      isSearchMode: false,
      pinnedDirs: ["/"],
    });
    const delProtected = protectedItems.find((i) => i.id === "delete");
    const cutProtected = protectedItems.find((i) => i.id === "cut");
    expect(delProtected?.disabled).toBe(true);
    expect(delProtected?.reason).toContain("directory contains read-only entries");
    expect(cutProtected?.disabled).toBe(true);
    expect(cutProtected?.reason).toContain("directory contains read-only entries");

    const roFile = makeEntry({
      name: "locked.txt",
      allow_upload: false,
      allow_delete: false,
    });
    const roItems = buildContextMenuItems({
      directory: baseDir,
      selectedEntries: [roFile],
      hasClipboard: true,
      isSearchMode: true,
      pinnedDirs: ["/"],
    });
    expect(roItems.find((i) => i.id === "rename")?.reason).toContain("entry is read-only");
    expect(roItems.find((i) => i.id === "delete")?.reason).toContain("entry is read-only");
    expect(roItems.find((i) => i.id === "copy-signed-link")?.disabled).toBe(false);
    expect(roItems.find((i) => i.id === "reveal")?.disabled).toBe(false);
  });

  test("buildDownloadTargets honors allow_archive, search subpaths, and uri_prefix", () => {
    const client = new DufsClient({ uriPrefix: "/sub/" });
    const entries = [
      makeEntry({ path_type: "Dir", name: "folder" }),
      makeEntry({ path_type: "File", name: "2026/a b.txt" }),
    ];

    expect(buildDownloadTargets(client, "/runs", entries, false)).toEqual([
      { url: "/sub/runs/2026/a%20b.txt", filename: "a b.txt", isDir: false },
    ]);
    expect(buildDownloadTargets(client, "/runs", entries, true)).toEqual([
      { url: "/sub/runs/folder/?zip", filename: "folder.zip", isDir: true },
      { url: "/sub/runs/2026/a%20b.txt", filename: "a b.txt", isDir: false },
    ]);
  });
});

describe("Slice 3: Recursive Search reveal and Auth signed links", () => {
  test("resolveSearchHitReveal computes parent directory and basename for slash-subpath search results", async () => {
    expect(resolveSearchHitReveal("/runs", "2026-12-09/checkpoints/step 40k.safetensors")).toEqual({
      parentHref: "/runs/2026-12-09/checkpoints",
      targetName: "step 40k.safetensors",
      entryPath: "/runs/2026-12-09/checkpoints/step 40k.safetensors",
    });

    const requestedUrls: string[] = [];
    const transport: DufsTransport = {
      async request(url) {
        requestedUrls.push(url);
        if (url === "/runs/?q=step&json") {
          return new Response(
            JSON.stringify({
              href: "/runs",
              kind: "Index",
              uri_prefix: "/",
              allow_upload: true,
              allow_delete: true,
              allow_search: true,
              allow_archive: true,
              dir_exists: true,
              auth: false,
              user: null,
              paths: [{ path_type: "File", name: "2026/sub/step.log", mtime: 100, size: 12 }],
            }),
            { status: 200 },
          );
        }
        if (url === "/runs/2026/sub/?json") {
          return new Response(
            JSON.stringify({
              href: "/runs/2026/sub",
              kind: "Index",
              uri_prefix: "/",
              allow_upload: true,
              allow_delete: true,
              allow_search: true,
              allow_archive: true,
              dir_exists: true,
              auth: false,
              user: null,
              paths: [{ path_type: "File", name: "step.log", mtime: 100, size: 12 }],
            }),
            { status: 200 },
          );
        }
        return new Response("", { status: 404 });
      },
    };

    const client = new DufsClient({ transport });
    const store = new WorkbenchStore({
      client,
      storage: null,
      pushHistory: () => {},
      setTitle: () => {},
    });
    const searchData = await client.searchDirectory("/runs", "step");
    expect(client.entryUrl("/runs", searchData.paths[0].name, false)).toBe("/runs/2026/sub/step.log");

    const reveal = resolveSearchHitReveal("/runs", searchData.paths[0].name);
    await store.navigateTo(reveal.parentHref, { focusName: reveal.targetName });
    expect(store.getState().directory.href).toBe("/runs/2026/sub");
    expect(store.getState().selection.focusedName).toBe("step.log");
    expect(requestedUrls).toEqual(["/runs/?q=step&json", "/runs/2026/sub/?json"]);
  });

  test("mintSignedEntryLink calls ?tokengen and builds ?token= or ?zip&token= URLs", async () => {
    const requested: string[] = [];
    const transport: DufsTransport = {
      async request(url) {
        requested.push(url);
        return new Response("tok_abc123\n", { status: 200 });
      },
    };
    const client = new DufsClient({ uriPrefix: "/sub/", transport });

    const fileUrl = await mintSignedEntryLink(
      client,
      "/runs",
      makeEntry({ path_type: "File", name: "2026/report final.txt" }),
      "http://127.0.0.1:5000",
    );
    expect(fileUrl).toBe("http://127.0.0.1:5000/sub/runs/2026/report%20final.txt?token=tok_abc123");

    const dirUrl = buildSignedEntryUrl(
      client,
      "/runs",
      makeEntry({ path_type: "Dir", name: "ckpts" }),
      "tok_dir",
      "http://127.0.0.1:5000",
    );
    expect(dirUrl).toBe("http://127.0.0.1:5000/sub/runs/ckpts/?zip&token=tok_dir");
    expect(requested).toEqual(["/sub/runs/2026/report%20final.txt?tokengen"]);
  });

  test("review fixes: CHECKAUTH targets dest subpath, directory copy Overwrite deletes dest first, and signed links respect allow_archive", async () => {
    const ops: Array<{ method: string; url: string }> = [];
    const transport: DufsTransport = {
      async request(url, init) {
        const method = init?.method ?? "GET";
        ops.push({ method, url });
        if (url === "/public/dest/?json") {
          return new Response(
            JSON.stringify({
              href: "/public/dest",
              kind: "Index",
              uri_prefix: "/",
              allow_upload: true,
              allow_delete: true,
              dir_exists: true,
              auth: true,
              user: null,
              paths: [{ path_type: "Dir", name: "tree", mtime: 100, size: 1 }],
            }),
            { status: 200 },
          );
        }
        if (url === "/src/tree/?json") {
          return new Response(
            JSON.stringify({
              href: "/src/tree",
              kind: "Index",
              uri_prefix: "/",
              allow_upload: true,
              allow_delete: true,
              dir_exists: true,
              auth: true,
              user: null,
              paths: [{ path_type: "File", name: "fresh.txt", mtime: 100, size: 5 }],
            }),
            { status: 200 },
          );
        }
        if (method === "CHECKAUTH") return new Response("", { status: 200 });
        if (method === "DELETE" || method === "COPY") return new Response(null, { status: 204 });
        if (method === "MKCOL") return new Response(null, { status: 201 });
        return new Response("", { status: 404 });
      },
    };
    const client = new DufsClient({ transport });

    await executeBatchPaste({
      client,
      mode: "copy",
      sourceDir: "/src",
      entries: [makeEntry({ path_type: "Dir", name: "tree" })],
      destDir: "/public/dest",
      resolveConflict: async () => ({ action: "overwrite", applyToAll: false }),
    });

    expect(ops).toContainEqual({ method: "CHECKAUTH", url: "/public/dest/" });
    const delIdx = ops.findIndex((o) => o.method === "DELETE" && o.url === "/public/dest/tree/");
    const mkcolIdx = ops.findIndex((o) => o.method === "MKCOL" && o.url === "/public/dest/tree/");
    expect(delIdx).toBeGreaterThan(-1);
    expect(mkcolIdx).toBeGreaterThan(delIdx);

    const noArchiveItems = buildContextMenuItems({
      directory: {
        href: "/",
        kind: "Index",
        uri_prefix: "/",
        allow_upload: true,
        allow_delete: true,
        allow_search: true,
        allow_archive: false,
        dir_exists: true,
        auth: true,
        user: "admin",
        paths: [],
      },
      selectedEntries: [makeEntry({ path_type: "Dir", name: "folder" })],
      hasClipboard: false,
      isSearchMode: false,
      pinnedDirs: ["/"],
    });
    const signedDir = noArchiveItems.find((i) => i.id === "copy-signed-link");
    expect(signedDir?.disabled).toBe(true);
    expect(signedDir?.reason).toContain("Archive (.zip) downloads are disabled");
  });

  test("buildDirectoryContextMenuItems builds sidebar/breadcrumb directory actions and mintSignedDirLink mints dir tokens", async () => {
    const authDir = {
      href: "/runs",
      kind: "Index" as const,
      uri_prefix: "/sub/",
      allow_upload: true,
      allow_delete: true,
      allow_search: true,
      allow_archive: true,
      dir_exists: true,
      auth: true,
      user: "admin",
      paths: [],
    };

    const rootItems = buildDirectoryContextMenuItems({
      dirPath: "/",
      directory: authDir,
      pinnedDirs: ["/"],
    });
    expect(rootItems.map((i) => i.id)).toEqual([
      "open",
      "reveal-in-tree",
      "download",
      "copy-url",
      "copy-signed-link",
      "pin",
    ]);
    const emptyPaneItems = buildContextMenuItems({
      directory: authDir,
      selectedEntries: [],
      hasClipboard: false,
      isSearchMode: false,
      pinnedDirs: ["/"],
    });
    expect(emptyPaneItems.find((i) => i.id === "refresh")).toBeUndefined();
    const rootPin = rootItems.find((i) => i.id === "pin");
    expect(rootPin?.label).toBe("Unpin from Sidebar");
    expect(rootPin?.disabled).toBe(true);
    expect(rootPin?.reason).toContain("Serve root");

    const subItems = buildDirectoryContextMenuItems({
      dirPath: "/runs/eval",
      directory: { ...authDir, allow_archive: false, auth: false, user: null },
      pinnedDirs: ["/"],
    });
    expect(subItems.find((i) => i.id === "reveal-in-tree")?.label).toBe("Reveal in Tree");
    const treeItems = buildDirectoryContextMenuItems({
      dirPath: "/runs/eval",
      directory: authDir,
      pinnedDirs: ["/"],
      includeRevealInTree: false,
    });
    expect(treeItems.find((i) => i.id === "reveal-in-tree")).toBeUndefined();
    expect(subItems.find((i) => i.id === "download")?.disabled).toBe(true);
    expect(subItems.find((i) => i.id === "copy-signed-link")).toBeUndefined();
    const subPin = subItems.find((i) => i.id === "pin");
    expect(subPin?.label).toBe("Pin to Sidebar");
    expect(subPin?.disabled).toBe(false);

    const dirEntryItems = buildContextMenuItems({
      directory: authDir,
      selectedEntries: [makeEntry({ path_type: "Dir", name: "checkpoints" })],
      hasClipboard: false,
      isSearchMode: false,
      pinnedDirs: ["/"],
    });
    expect(dirEntryItems.find((i) => i.id === "reveal-in-tree")).toMatchObject({
      label: "Reveal in Tree",
      disabled: false,
    });
    const fileEntryItems = buildContextMenuItems({
      directory: authDir,
      selectedEntries: [makeEntry({ path_type: "File", name: "notes.txt" })],
      hasClipboard: false,
      isSearchMode: false,
      pinnedDirs: ["/"],
    });
    expect(fileEntryItems.find((i) => i.id === "reveal-in-tree")).toBeUndefined();

    const requested: string[] = [];
    const client = new DufsClient({
      uriPrefix: "/sub/",
      transport: {
        async request(url) {
          requested.push(url);
          return new Response("tok_dir99\n", { status: 200 });
        },
      },
    });
    const signed = await mintSignedDirLink(client, "/runs/eval", "http://127.0.0.1:5000");
    expect(signed).toBe("http://127.0.0.1:5000/sub/runs/eval/?zip&token=tok_dir99");
    expect(requested).toEqual(["/sub/runs/eval/?tokengen"]);
  });
});
