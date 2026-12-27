import { describe, expect, test } from "bun:test";
import { resolveRootLabel } from "../../src/lib/format";
import {
  DufsApiError,
  DufsClient,
  browserPathToDirHref,
  buildDirJsonUrl,
  buildDirUrl,
  buildEntryUrl,
  decodeBase64Utf8,
  parseInitialPayload,
  type DufsTransport,
  type IndexPayload,
} from "../../src/api/dufsClient";

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

describe("DufsClient payload decoding, normalization & URL building", () => {
  test("decodes UTF-8 base64 __INDEX_DATA__ with CJK and emoji names intact", () => {
    const payload: IndexPayload = {
      href: "/训练日志/🚀run",
      kind: "Index",
      uri_prefix: "/sub/",
      allow_upload: true,
      allow_delete: false,
      allow_search: true,
      allow_archive: true,
      dir_exists: true,
      auth: false,
      user: null,
      paths: [
        {
          path_type: "File",
          name: "指标-📊.jsonl",
          mtime: 1765300000000,
          size: 2048,
        },
      ],
    };

    const b64 = encodeBase64Utf8(JSON.stringify(payload));
    expect(decodeBase64Utf8(b64)).toBe(JSON.stringify(payload));

    const boot = parseInitialPayload(b64);
    expect(boot.mode).toBe("index");
    if (boot.mode !== "index") throw new Error("expected index boot");
    expect(boot.directory.href).toBe("/训练日志/🚀run");
    expect(boot.directory.uri_prefix).toBe("/sub/");
    expect(boot.directory.paths[0].name).toBe("指标-📊.jsonl");
  });

  test("normalizes dufs 0.47.0 missing PathItem permissions from parent IndexPayload and preserves 0.48+ overrides", () => {
    const payload: IndexPayload = {
      href: "/",
      kind: "Index",
      uri_prefix: "/",
      allow_upload: true,
      allow_delete: false,
      dir_exists: true,
      auth: false,
      user: null,
      paths: [
        {
          path_type: "File",
          name: "legacy-047.log",
          mtime: 1000,
          size: 42,
        },
        {
          path_type: "Dir",
          name: "locked-sub",
          mtime: 2000,
          size: 3,
          allow_upload: false,
          allow_delete: false,
          readonly_descendant: true,
        },
      ],
    };

    const boot = parseInitialPayload(encodeBase64Utf8(JSON.stringify(payload)));
    if (boot.mode !== "index") throw new Error("expected index boot");
    expect(boot.directory.paths[0]).toEqual({
      path_type: "File",
      name: "legacy-047.log",
      mtime: 1000,
      size: 42,
      etag: null,
      allow_upload: true,
      allow_delete: false,
      readonly_descendant: false,
    });
    expect(boot.directory.paths[1]).toEqual({
      path_type: "Dir",
      name: "locked-sub",
      mtime: 2000,
      size: 3,
      etag: null,
      allow_upload: false,
      allow_delete: false,
      readonly_descendant: true,
    });
  });

  test("resolves parentHref and targetName for Edit and View deep-link payloads", () => {
    const editPayload: IndexPayload = {
      href: "/runs/2026/config.yaml",
      kind: "Edit",
      uri_prefix: "/files/",
      allow_upload: true,
      allow_delete: true,
      auth: false,
      user: null,
      editable: true,
    };
    const editBoot = parseInitialPayload(encodeBase64Utf8(JSON.stringify(editPayload)));
    expect(editBoot.mode).toBe("entry");
    if (editBoot.mode !== "entry") throw new Error("expected entry boot");
    expect(editBoot.openAction).toBe("edit");
    expect(editBoot.parentHref).toBe("/runs/2026");
    expect(editBoot.targetName).toBe("config.yaml");

    const viewPayload: IndexPayload = {
      href: "/readme.md",
      kind: "View",
      uri_prefix: "/",
      allow_upload: false,
      allow_delete: false,
      auth: false,
      user: null,
      editable: false,
    };
    const viewBoot = parseInitialPayload(encodeBase64Utf8(JSON.stringify(viewPayload)));
    if (viewBoot.mode !== "entry") throw new Error("expected entry boot");
    expect(viewBoot.openAction).toBe("quick-look");
    expect(viewBoot.parentHref).toBe("/");
    expect(viewBoot.targetName).toBe("readme.md");
  });

  test("builds uri_prefix-aware URLs and decodes browser pathname back to dirHref", () => {
    expect(buildDirUrl("/sub/", "/")).toBe("/sub/");
    expect(buildDirUrl("/sub/", "/runs/2026 #1")).toBe("/sub/runs/2026%20%231/");
    expect(buildDirJsonUrl("/sub/", "/runs/basalt")).toBe("/sub/runs/basalt/?json");
    expect(buildEntryUrl("/sub/", "/runs", "sub/a b.log", false)).toBe("/sub/runs/sub/a%20b.log");
    expect(buildEntryUrl("/", "/", "checkpoints", true)).toBe("/checkpoints/");
    expect(browserPathToDirHref("/sub/", "/sub/runs/2026%20%231/")).toBe("/runs/2026 #1");
    expect(browserPathToDirHref("/sub/", "/sub")).toBe("/");
  });

  test("maps x-dufs-error-code headers to typed DufsApiError on non-2xx responses", async () => {
    const transport: DufsTransport = {
      async request() {
        return new Response("Destination is read-only", {
          status: 403,
          headers: { "x-dufs-error-code": "readonly-descendant" },
        });
      },
    };
    const client = new DufsClient({ uriPrefix: "/sub/", transport });
    await expect(client.deleteEntry("/runs/protected")).rejects.toMatchObject({
      name: "DufsApiError",
      status: 403,
      code: "readonly-descendant",
    });
    try {
      await client.deleteEntry("/runs/protected");
    } catch (err) {
      expect(err).toBeInstanceOf(DufsApiError);
    }
  });
});

import {
  WorkbenchStore,
  applyMarqueeSelection,
  moveSelectionFocus,
  selectRangeInList,
  sortAndFilterEntries,
} from "../../src/state/workbenchStore";

describe("SelectionModel, sorting/filtering & WorkbenchStore", () => {
  test("groups folders above files and sorts alphanumerically by Name, Size, or Modified", () => {
    const entries = [
      { path_type: "File" as const, name: "step10.log", mtime: 300, size: 100, etag: null, allow_upload: true, allow_delete: true, readonly_descendant: false },
      { path_type: "Dir" as const, name: "zeta", mtime: 100, size: 5, etag: null, allow_upload: true, allow_delete: true, readonly_descendant: false },
      { path_type: "File" as const, name: "step2.log", mtime: 500, size: 5000, etag: null, allow_upload: true, allow_delete: true, readonly_descendant: false },
      { path_type: "SymlinkDir" as const, name: "alpha-link", mtime: 400, size: 2, etag: null, allow_upload: true, allow_delete: true, readonly_descendant: false },
    ];

    const byNameAsc = sortAndFilterEntries(entries, "name", true, "");
    expect(byNameAsc.map((e) => e.name)).toEqual(["alpha-link", "zeta", "step2.log", "step10.log"]);

    const bySizeDesc = sortAndFilterEntries(entries, "size", false, "");
    expect(bySizeDesc.map((e) => e.name)).toEqual(["zeta", "alpha-link", "step2.log", "step10.log"]);

    const filtered = sortAndFilterEntries(entries, "name", true, "STEP");
    expect(filtered.map((e) => e.name)).toEqual(["step2.log", "step10.log"]);
  });

  test("handles Shift range, keyboard stepping, and Marquee selection", () => {
    const names = ["a", "b", "c", "d", "e"];
    let sel = moveSelectionFocus(names, { selectedNames: new Set(), focusedName: null, anchorName: null }, 1, false);
    expect([...sel.selectedNames]).toEqual(["a"]);

    sel = selectRangeInList(names, sel, "d", false);
    expect([...sel.selectedNames]).toEqual(["a", "b", "c", "d"]);
    expect(sel.focusedName).toBe("d");

    sel = moveSelectionFocus(names, sel, 1, true);
    expect([...sel.selectedNames]).toEqual(["a", "b", "c", "d", "e"]);

    const marqueeSel = applyMarqueeSelection(["c", "e"], new Set());
    expect([...marqueeSel.selectedNames]).toEqual(["c", "e"]);

    // Additive marquee intersects against pre-drag snapshot, so shrinking removes transient hits
    const base = new Set(["a"]);
    const expanded = applyMarqueeSelection(["b", "c"], base);
    expect([...expanded.selectedNames]).toEqual(["a", "b", "c"]);
    const shrunk = applyMarqueeSelection(["b"], base);
    expect([...shrunk.selectedNames]).toEqual(["a", "b"]);
  });

  test("hydrates initial IndexData with zero fetches, navigates via ?json, and expands Sidebar tree lazily without changing current Directory", async () => {
    const requests: string[] = [];
    const transport: DufsTransport = {
      async request(url) {
        requests.push(url);
        if (url === "/sub/runs/?json") {
          return new Response(
            JSON.stringify({
              href: "/runs",
              kind: "Index",
              uri_prefix: "/sub/",
              allow_upload: true,
              allow_delete: true,
              allow_search: true,
              allow_archive: true,
              dir_exists: true,
              auth: false,
              user: null,
              paths: [
                { path_type: "Dir", name: "2026-12-09", mtime: 1000, size: 2 },
                { path_type: "File", name: "summary.md", mtime: 1000, size: 120 },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url === "/sub/datasets/?json") {
          return new Response(
            JSON.stringify({
              href: "/datasets",
              kind: "Index",
              uri_prefix: "/sub/",
              allow_upload: false,
              allow_delete: false,
              dir_exists: true,
              auth: false,
              user: null,
              paths: [
                { path_type: "Dir", name: "shards", mtime: 1000, size: 10 },
                { path_type: "File", name: "manifest.json", mtime: 1000, size: 50 },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      },
    };

    const initialB64 = encodeBase64Utf8(
      JSON.stringify({
        href: "/",
        kind: "Index",
        uri_prefix: "/sub/",
        allow_upload: true,
        allow_delete: false,
        allow_search: true,
        allow_archive: true,
        dir_exists: true,
        auth: false,
        user: null,
        paths: [
          { path_type: "Dir", name: "runs", mtime: 1000, size: 2 },
          { path_type: "Dir", name: "datasets", mtime: 1000, size: 2 },
        ],
      }),
    );

    const pushedUrls: string[] = [];
    const store = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/sub/", transport }),
      pushHistory: (url) => pushedUrls.push(url),
    });

    await store.hydrateFromBase64(initialB64);
    expect(requests).toEqual([]); // zero extra fetch on initial Index hydration
    expect(store.getState().directory.href).toBe("/");

    // Lazy sidebar expand of /datasets does NOT navigate current Directory
    await store.toggleTreeExpand("/datasets");
    expect(requests).toEqual(["/sub/datasets/?json"]);
    expect(store.getState().directory.href).toBe("/");
    expect(store.getState().treeChildren["/datasets"]?.map((e) => e.name)).toEqual(["shards"]);

    // Navigate to /runs updates Directory and pushes history
    await store.navigateTo("/runs");
    expect(requests).toEqual(["/sub/datasets/?json", "/sub/runs/?json"]);
    expect(store.getState().directory.href).toBe("/runs");
    expect(pushedUrls).toEqual(["/sub/runs/"]);
  });

  test("clearTreeCache + refresh preserves and refreshes expanded Sidebar tree branches without collapsing", async () => {
    let runVersion = 1;
    let datasetsChildren = [{ path_type: "Dir" as const, name: "shards", mtime: 1000, size: 10 }];
    let rootChildren = [
      { path_type: "Dir" as const, name: "runs", mtime: 1000, size: 2 },
      { path_type: "Dir" as const, name: "datasets", mtime: 1000, size: 2 },
    ];
    const requests: string[] = [];
    const transport: DufsTransport = {
      async request(url) {
        requests.push(url);
        if (url === "/?json") {
          return new Response(
            JSON.stringify({
              href: "/",
              kind: "Index",
              uri_prefix: "/",
              allow_upload: true,
              allow_delete: true,
              dir_exists: true,
              auth: false,
              user: null,
              paths: rootChildren,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url === "/datasets/?json") {
          return new Response(
            JSON.stringify({
              href: "/datasets",
              kind: "Index",
              uri_prefix: "/",
              allow_upload: true,
              allow_delete: true,
              dir_exists: true,
              auth: false,
              user: null,
              paths: datasetsChildren,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url === "/runs/?json") {
          return new Response(
            JSON.stringify({
              href: "/runs",
              kind: "Index",
              uri_prefix: "/",
              allow_upload: true,
              allow_delete: true,
              dir_exists: true,
              auth: false,
              user: null,
              paths: [{ path_type: "Dir", name: `v${runVersion}`, mtime: 1000, size: 1 }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      },
    };

    const initialB64 = encodeBase64Utf8(
      JSON.stringify({
        href: "/",
        kind: "Index",
        uri_prefix: "/",
        allow_upload: true,
        allow_delete: true,
        dir_exists: true,
        auth: false,
        user: null,
        paths: rootChildren,
      }),
    );

    const store = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/", transport }),
      pushHistory: () => {},
    });
    await store.hydrateFromBase64(initialB64);
    await store.toggleTreeExpand("/datasets");
    await store.navigateTo("/runs");

    // Mutate remote state before Refresh
    rootChildren = [...rootChildren, { path_type: "Dir", name: "models", mtime: 1000, size: 1 }];
    datasetsChildren = [{ path_type: "Dir", name: "shards-v2", mtime: 1000, size: 10 }];
    runVersion = 2;
    requests.length = 0;

    await store.refresh({ refreshTree: true });
    // Wait for background expanded-branch re-fetches to settle
    await new Promise((r) => setTimeout(r, 10));

    expect(store.getState().expandedTreePaths.has("/")).toBe(true);
    expect(store.getState().expandedTreePaths.has("/datasets")).toBe(true);
    expect(store.getState().treeChildren["/"]?.map((e) => e.name)).toEqual(["runs", "datasets", "models"]);
    expect(store.getState().treeChildren["/datasets"]?.map((e) => e.name)).toEqual(["shards-v2"]);
    expect(store.getState().treeChildren["/runs"]?.map((e) => e.name)).toEqual(["v2"]);
    expect(requests.filter((r) => r === "/runs/?json").length).toBe(1);
  });

  test("persists expanded Sidebar tree across full reload on a subfolder, prunes missing paths, and preserves explicit root collapse", async () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };

    const makeIndexPayload = (href: string, dirs: string[]) => ({
      href,
      kind: "Index",
      uri_prefix: "/sub/",
      allow_upload: true,
      allow_delete: true,
      dir_exists: true,
      auth: false,
      user: null,
      paths: dirs.map((name) => ({ path_type: "Dir" as const, name, mtime: 1000, size: 1 })),
    });

    const requests: string[] = [];
    const transport: DufsTransport = {
      async request(url) {
        requests.push(url);
        if (url === "/sub/?json") {
          return new Response(JSON.stringify(makeIndexPayload("/", ["runs", "datasets"])), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url === "/sub/runs/?json") {
          return new Response(JSON.stringify(makeIndexPayload("/runs", ["2026-12-09"])), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url === "/sub/runs/2026-12-09/?json") {
          return new Response(JSON.stringify(makeIndexPayload("/runs/2026-12-09", ["checkpoints"])), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url === "/sub/stale/?json") {
          return new Response("Not Found", { status: 404 });
        }
        return new Response("Not Found", { status: 404 });
      },
    };

    const store1 = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/sub/", transport }),
      storage,
      pushHistory: () => {},
    });
    await store1.hydrateFromBase64(encodeBase64Utf8(JSON.stringify(makeIndexPayload("/", ["runs", "datasets"]))));
    await store1.toggleTreeExpand("/runs");
    await store1.toggleTreeExpand("/runs/2026-12-09");
    await store1.toggleTreeExpand("/missing");
    // Failed 404 toggle does not persist "/missing"
    expect(JSON.parse(map.get("dufs_expanded_tree") ?? "[]")).toEqual(["/", "/runs", "/runs/2026-12-09"]);

    // Collapse "/runs" while keeping "/runs/2026-12-09" expanded underneath, and inject a deleted "/stale" dir
    await store1.toggleTreeExpand("/runs");
    map.set("dufs_expanded_tree", JSON.stringify(["/", "/runs/2026-12-09", "/stale"]));

    // Simulate full browser reload (Ctrl-R) on /datasets/ with a fresh WorkbenchStore + __INDEX_DATA__
    requests.length = 0;
    const reloaded = new WorkbenchStore({
      client: new DufsClient({ transport }),
      storage,
      pushHistory: () => {},
    });
    await reloaded.hydrateFromBase64(encodeBase64Utf8(JSON.stringify(makeIndexPayload("/datasets", ["shards"]))));
    await new Promise((r) => setTimeout(r, 10));

    // Only visible expanded branches ("/" and "/stale") are fetched; hidden "/runs/2026-12-09" stays lazy
    expect(requests.sort()).toEqual(["/sub/?json", "/sub/stale/?json"]);
    expect([...reloaded.getState().expandedTreePaths].sort()).toEqual(["/", "/runs/2026-12-09"]);
    expect(JSON.parse(map.get("dufs_expanded_tree") ?? "[]").sort()).toEqual(["/", "/runs/2026-12-09"]);
    expect(reloaded.getState().treeChildren["/"]?.map((e) => e.name)).toEqual(["runs", "datasets"]);
    expect(reloaded.getState().treeChildren["/datasets"]?.map((e) => e.name)).toEqual(["shards"]);
    expect(reloaded.getState().loadingTreePaths.size).toBe(0);

    // Expanding "/runs" lazily fetches "/runs" and its restored expanded child "/runs/2026-12-09"
    requests.length = 0;
    await reloaded.toggleTreeExpand("/runs");
    await new Promise((r) => setTimeout(r, 10));
    expect(requests.sort()).toEqual(["/sub/runs/2026-12-09/?json", "/sub/runs/?json"]);
    expect(reloaded.getState().treeChildren["/runs"]?.map((e) => e.name)).toEqual(["2026-12-09"]);
    expect(reloaded.getState().treeChildren["/runs/2026-12-09"]?.map((e) => e.name)).toEqual(["checkpoints"]);

    // Explicitly collapsing root "/" persists and remains collapsed across reload
    await reloaded.toggleTreeExpand("/");
    await reloaded.toggleTreeExpand("/runs");
    await reloaded.toggleTreeExpand("/runs/2026-12-09");
    expect(JSON.parse(map.get("dufs_expanded_tree") ?? "null")).toEqual([]);

    const collapsedReload = new WorkbenchStore({
      client: new DufsClient({ transport }),
      storage,
      pushHistory: () => {},
    });
    requests.length = 0;
    await collapsedReload.hydrateFromBase64(encodeBase64Utf8(JSON.stringify(makeIndexPayload("/", ["runs", "datasets"]))));
    expect(collapsedReload.getState().expandedTreePaths.size).toBe(0);
    expect(requests).toEqual([]);
  });

  test("revealInTree opens Sidebar, expands and fetches ancestor chain without expanding target, and listSubdirectories reuses treeChildren cache", async () => {
    const map = new Map<string, string>();
    map.set("dufs_sidebar_open", "false");
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };

    const makeIndexPayload = (href: string, dirs: string[]) => ({
      href,
      kind: "Index",
      uri_prefix: "/",
      allow_upload: true,
      allow_delete: true,
      dir_exists: true,
      auth: false,
      user: null,
      paths: dirs.map((name) => ({ path_type: "Dir" as const, name, mtime: 1000, size: 1 })),
    });

    const requests: string[] = [];
    const transport: DufsTransport = {
      async request(url) {
        requests.push(url);
        if (url === "/runs/?json") {
          return new Response(JSON.stringify(makeIndexPayload("/runs", ["2026-12-09", "2026-12-10"])), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url === "/runs/2026-12-09/?json") {
          return new Response(JSON.stringify(makeIndexPayload("/runs/2026-12-09", ["checkpoints", "logs"])), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url === "/datasets/?json") {
          return new Response(JSON.stringify(makeIndexPayload("/datasets", ["shards"])), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("Not Found", { status: 404 });
      },
    };

    const store = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/", transport }),
      storage,
      pushHistory: () => {},
    });
    await store.hydrateFromBase64(encodeBase64Utf8(JSON.stringify(makeIndexPayload("/", ["runs", "datasets"]))));
    expect(store.getState().sidebarOpen).toBe(false);
    requests.length = 0;

    await store.revealInTree("/runs/2026-12-09/checkpoints");
    expect(store.getState().sidebarOpen).toBe(true);
    expect(map.get("dufs_sidebar_open")).toBe("true");
    expect([...store.getState().expandedTreePaths].sort()).toEqual(["/", "/runs", "/runs/2026-12-09"]);
    expect(requests.sort()).toEqual(["/runs/2026-12-09/?json", "/runs/?json"]);
    expect(JSON.parse(map.get("dufs_expanded_tree") ?? "[]").sort()).toEqual(["/", "/runs", "/runs/2026-12-09"]);
    expect(store.getState().treeChildren["/runs/2026-12-09"]?.map((e) => e.name)).toEqual(["checkpoints", "logs"]);

    // listSubdirectories reuses cached /runs without fetching, and fetches+caches uncached /datasets
    requests.length = 0;
    const cachedRuns = await store.listSubdirectories("/runs");
    expect(cachedRuns.map((e) => e.name)).toEqual(["2026-12-09", "2026-12-10"]);
    expect(requests).toEqual([]);

    const fetchedDatasets = await store.listSubdirectories("/datasets");
    expect(fetchedDatasets.map((e) => e.name)).toEqual(["shards"]);
    expect(requests).toEqual(["/datasets/?json"]);
    expect(store.getState().treeChildren["/datasets"]?.map((e) => e.name)).toEqual(["shards"]);
  });
});

import { computeVirtualGridRange, computeVirtualRowRange } from "../../src/lib/useVirtualRows";
import { rewriteDistHtml } from "../../scripts/postbuild";

describe("Virtualization windowing (10,000 entries) & postbuild HTML rewrite", () => {
  test("computes bounded visible slice for 10,000 Details rows and Icons grid rows", () => {
    const rowWin = computeVirtualRowRange({
      totalItems: 10_000,
      rowHeight: 32,
      scrollTop: 16_000, // row 500
      viewportHeight: 640, // 20 rows visible
      overscan: 4,
    });
    expect(rowWin.totalHeight).toBe(320_000);
    expect(rowWin.startIndex).toBe(496);
    expect(rowWin.endIndex).toBe(524);
    expect(rowWin.endIndex - rowWin.startIndex).toBe(28);

    const gridWin = computeVirtualGridRange({
      totalItems: 10_000,
      columns: 4,
      rowStride: 158,
      paddingTop: 16,
      scrollTop: 1600,
      viewportHeight: 640,
      overscanRows: 2,
    });
    expect(gridWin.totalRows).toBe(2500);
    expect(gridWin.startIndex).toBeGreaterThanOrEqual(0);
    expect(gridWin.endIndex - gridWin.startIndex).toBeLessThan(40);
  });

  test("postbuild rewrites asset URLs to __ASSETS_PREFIX__ and enforces placeholders", () => {
    const sample = `<!doctype html><html><head><script type="module" crossorigin src="./assets/index-abc123.js"></script><link rel="stylesheet" crossorigin href="/assets/index-def456.css"></head><body><template id="index-data">__INDEX_DATA__</template></body></html>`;
    const out = rewriteDistHtml(sample);
    expect(out).toContain('src="__ASSETS_PREFIX__assets/index-abc123.js"');
    expect(out).toContain('href="__ASSETS_PREFIX__assets/index-def456.css"');
    expect(out).not.toContain("crossorigin");
    expect(out).toContain('<template id="index-data">__INDEX_DATA__</template>');

    expect(() => rewriteDistHtml("<html><body>no template</body></html>")).toThrow();
  });

  test("clamps inspectorWidth between 280 and 640 px", () => {
    const store = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/" }),
    });
    expect(store.getState().inspectorWidth).toBe(320);

    store.setInspectorWidth(200);
    expect(store.getState().inspectorWidth).toBe(280);

    store.setInspectorWidth(560);
    expect(store.getState().inspectorWidth).toBe(560);

    store.setInspectorWidth(800);
    expect(store.getState().inspectorWidth).toBe(640);
  });

  test("clamps, persists, and resets detailsColWidths", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };
    const store = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/" }),
      storage,
    });
    expect(store.getState().detailsColWidths).toEqual({
      nameMin: 220,
      kind: 96,
      size: 108,
      mtime: 146,
    });

    store.setDetailsColWidths({ nameMin: 40, kind: 400, size: 120.6, mtime: 20 });
    expect(store.getState().detailsColWidths).toEqual({
      nameMin: 120,
      kind: 320,
      size: 121,
      mtime: 88,
    });

    const restored = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/" }),
      storage,
    });
    expect(restored.getState().detailsColWidths).toEqual({
      nameMin: 120,
      kind: 320,
      size: 121,
      mtime: 88,
    });

    restored.resetDetailsColWidths();
    expect(restored.getState().detailsColWidths).toEqual({
      nameMin: 220,
      kind: 96,
      size: 108,
      mtime: 146,
    });
  });

  test("tracks in-app historyIndex and historyMaxIndex across navigate, popstate, truncation, and refresh", async () => {
    const makePayload = (href: string) => ({
      href,
      kind: "Index",
      uri_prefix: "/",
      allow_upload: true,
      allow_delete: true,
      dir_exists: true,
      auth: false,
      user: null,
      paths: [],
    });

    const transport: DufsTransport = {
      async request(url) {
        if (url === "/?json") return new Response(JSON.stringify(makePayload("/")), { status: 200 });
        if (url === "/runs/?json") return new Response(JSON.stringify(makePayload("/runs")), { status: 200 });
        if (url === "/datasets/?json") return new Response(JSON.stringify(makePayload("/datasets")), { status: 200 });
        if (url === "/logs/?json") return new Response(JSON.stringify(makePayload("/logs")), { status: 200 });
        return new Response("Not Found", { status: 404 });
      },
    };

    const pushed: Array<{ url: string; dirHref: string; idx: number | undefined }> = [];
    const replaced: Array<{ url: string; dirHref: string; idx: number }> = [];
    const store = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/", transport }),
      storage: null,
      pushHistory: (url, dirHref, idx) => pushed.push({ url, dirHref, idx }),
      replaceHistory: (url, dirHref, idx) => replaced.push({ url, dirHref, idx }),
    });

    await store.hydrateFromBase64(encodeBase64Utf8(JSON.stringify(makePayload("/"))));
    expect(store.getState().historyIndex).toBe(0);
    expect(store.getState().historyMaxIndex).toBe(0);
    expect(replaced).toEqual([{ url: "/", dirHref: "/", idx: 0 }]);

    await store.navigateTo("/runs");
    await store.navigateTo("/datasets");
    expect(store.getState().historyIndex).toBe(2);
    expect(store.getState().historyMaxIndex).toBe(2);
    expect(pushed).toEqual([
      { url: "/runs/", dirHref: "/runs", idx: 1 },
      { url: "/datasets/", dirHref: "/datasets", idx: 2 },
    ]);

    // Back to /runs (index 1) -> max remains 2 so Forward is enabled
    await store.handlePopState("/runs/", "", { dirHref: "/runs", wbHistoryIndex: 1 });
    expect(store.getState().historyIndex).toBe(1);
    expect(store.getState().historyMaxIndex).toBe(2);

    // Refresh preserves history bounds
    await store.refresh();
    expect(store.getState().historyIndex).toBe(1);
    expect(store.getState().historyMaxIndex).toBe(2);

    // Forward to /datasets (index 2)
    await store.handlePopState("/datasets/", "", { dirHref: "/datasets", wbHistoryIndex: 2 });
    expect(store.getState().historyIndex).toBe(2);
    expect(store.getState().historyMaxIndex).toBe(2);

    // Back to / (index 0), then navigate to /logs truncates forward stack (max becomes 1)
    await store.handlePopState("/", "", { dirHref: "/", wbHistoryIndex: 0 });
    expect(store.getState().historyIndex).toBe(0);
    expect(store.getState().historyMaxIndex).toBe(2);

    await store.navigateTo("/logs");
    expect(store.getState().historyIndex).toBe(1);
    expect(store.getState().historyMaxIndex).toBe(1);
    expect(pushed.at(-1)).toEqual({ url: "/logs/", dirHref: "/logs", idx: 1 });

    // Back to / (index 0, max 1), then pushCurrentHistory (cancelled dirty-editor popstate) truncates forward stack
    await store.handlePopState("/", "", { dirHref: "/", wbHistoryIndex: 0 });
    expect(store.canGoBack()).toBe(false);
    expect(store.canGoForward()).toBe(true);
    store.pushCurrentHistory();
    expect(store.getState().historyIndex).toBe(0);
    expect(store.getState().historyMaxIndex).toBe(0);
    expect(store.canGoForward()).toBe(false);

    // Deep-link entry boot (?view / ?edit) stamps wbHistoryIndex: 0 preserving entry URL
    const entryReplaced: Array<{ url: string; dirHref: string; idx: number }> = [];
    const entryStore = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/", transport }),
      storage: null,
      pushHistory: () => {},
      replaceHistory: (url, dirHref, idx) => entryReplaced.push({ url, dirHref, idx }),
    });
    await entryStore.hydrateFromBase64(
      encodeBase64Utf8(
        JSON.stringify({
          href: "/runs/summary.md",
          kind: "View",
          uri_prefix: "/",
          allow_upload: true,
          allow_delete: true,
          auth: false,
          user: null,
          editable: true,
        }),
      ),
    );
    expect(entryReplaced).toEqual([{ url: "/runs/summary.md", dirHref: "/runs", idx: 0 }]);
    expect(entryStore.getState().historyIndex).toBe(0);
    expect(entryStore.getState().historyMaxIndex).toBe(0);
  });
});

describe("resolveRootLabel", () => {
  test("resolves serve root label from host override, uri_prefix, or default Files", () => {
    const g = globalThis as { __DUFS_ROOT_LABEL__?: unknown };
    const prev = g.__DUFS_ROOT_LABEL__;
    try {
      delete g.__DUFS_ROOT_LABEL__;
      expect(resolveRootLabel()).toBe("Files");
      expect(resolveRootLabel("/")).toBe("Files");
      expect(resolveRootLabel("/photos/")).toBe("photos");
      expect(resolveRootLabel("/team/shared%20files")).toBe("shared files");
      expect(resolveRootLabel("/%20/")).toBe("Files");
      expect(resolveRootLabel("/%E0%A4%A/")).toBe("%E0%A4%A");

      g.__DUFS_ROOT_LABEL__ = "   ";
      expect(resolveRootLabel("/")).toBe("Files");
      expect(resolveRootLabel("/photos/")).toBe("photos");

      g.__DUFS_ROOT_LABEL__ = "  ai_workspace  ";
      expect(resolveRootLabel("/")).toBe("ai_workspace");
      expect(resolveRootLabel("/photos/")).toBe("ai_workspace");

      g.__DUFS_ROOT_LABEL__ = 42;
      expect(resolveRootLabel("/")).toBe("Files");
    } finally {
      if (prev === undefined) {
        delete g.__DUFS_ROOT_LABEL__;
      } else {
        g.__DUFS_ROOT_LABEL__ = prev;
      }
    }
  });
});

describe("WorkbenchStore narrow viewport defaults vs saved prefs", () => {
  test("collapses sidebar and inspector by default on narrow viewports, respects saved prefs, and ignores 0px initial layout", () => {
    const emptyMap = new Map<string, string>();
    const emptyStorage: StorageLike = {
      getItem: (k) => emptyMap.get(k) ?? null,
      setItem: (k, v) => void emptyMap.set(k, v),
    };

    const narrowDefault = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/" }),
      storage: emptyStorage,
      viewportWidth: 853,
    });
    expect(narrowDefault.getState().sidebarOpen).toBe(false);
    expect(narrowDefault.getState().inspectorOpen).toBe(false);

    const savedMap = new Map<string, string>([
      ["dufs_sidebar_open", "true"],
      ["dufs_inspector_open", "true"],
    ]);
    const savedStorage: StorageLike = {
      getItem: (k) => savedMap.get(k) ?? null,
      setItem: (k, v) => void savedMap.set(k, v),
    };
    const narrowSaved = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/" }),
      storage: savedStorage,
      viewportWidth: 853,
    });
    expect(narrowSaved.getState().sidebarOpen).toBe(true);
    expect(narrowSaved.getState().inspectorOpen).toBe(true);

    const zeroViewport = new WorkbenchStore({
      client: new DufsClient({ uriPrefix: "/" }),
      storage: emptyStorage,
      viewportWidth: 0,
    });
    expect(zeroViewport.getState().sidebarOpen).toBe(true);
    expect(zeroViewport.getState().inspectorOpen).toBe(true);
  });
});
