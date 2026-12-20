import { describe, expect, test } from "bun:test";
import { DufsClient, type DufsTransport, type Entry } from "../../src/api/dufsClient";
import { TokenCache } from "../../src/dnd/tokenCache";
import {
  DUFS_DRAG_MIME,
  applyEntryDragStart,
  buildDragOutData,
  clearActiveLocalDrag,
  collectCrossInstanceDropFiles,
  collectDroppedFiles,
  createFolderDropHandlers,
  executeInternalDrop,
  extractDroppedRemoteUrls,
  isSameInstanceDragPayload,
  parseInternalDragPayload,
  readAllDirectoryEntries,
} from "../../src/dnd/entryDragDrop";
import {
  shouldAutoCollapseTransferDrawer,
} from "../../src/transfers/TransferDrawer";
import { SpeedMeter, TransferQueue, type TransferQueueSnapshot, type TransferTransport } from "../../src/transfers/transferQueue";
import { prepareUploadPlan } from "../../src/transfers/uploadPlan";

function makeEntry(name: string, pathType: Entry["path_type"] = "File", size = 128): Entry {
  return {
    path_type: pathType,
    name,
    mtime: 1_700_000_000_000,
    size,
    etag: null,
    allow_upload: true,
    allow_delete: true,
    readonly_descendant: false,
  };
}

describe("Ticket 05 Slice 1: TokenCache pre-minting for authenticated drag-out", () => {
  test("debounces selection changes, mints ?tokengen when user is logged in, caches within TTL, and clears on invalidate", async () => {
    const calls: string[] = [];
    let seq = 0;
    const transport: DufsTransport = {
      async request(url) {
        calls.push(url);
        seq++;
        return new Response(`tok-${seq}`, { status: 200 });
      },
    };
    const client = new DufsClient({ uriPrefix: "/", transport });
    let now = 1000;
    const cache = new TokenCache(client, { debounceMs: 15, ttlMs: 5000, now: () => now });

    // Anonymous (user: null) must NOT pre-mint tokens
    cache.schedulePrefetch("/docs", [makeEntry("a.txt")], { auth: true, user: null });
    await new Promise((r) => setTimeout(r, 35));
    expect(calls).toEqual([]);

    // Rapid selection changes coalesce via debounce
    cache.schedulePrefetch("/docs", [makeEntry("a.txt")], { auth: true, user: "admin" });
    cache.schedulePrefetch("/docs", [makeEntry("b.txt"), makeEntry("sub", "Dir")], { auth: true, user: "admin" });
    await new Promise((r) => setTimeout(r, 40));

    expect(calls).toEqual(["/docs/b.txt?tokengen", "/docs/sub/?tokengen"]);
    expect(cache.getCachedToken("/docs/b.txt", false)).toBe("tok-1");
    expect(cache.getCachedToken("/docs/sub", true)).toBe("tok-2");
    expect(cache.getCachedToken("/docs/a.txt", false)).toBeNull();

    // Second prefetch within TTL reuses cached tokens without extra network requests
    cache.schedulePrefetch("/docs", [makeEntry("b.txt")], { auth: true, user: "admin" });
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.length).toBe(2);

    // Expired TTL returns null and triggers fresh mint
    now += 6000;
    expect(cache.getCachedToken("/docs/b.txt", false)).toBeNull();
    cache.schedulePrefetch("/docs", [makeEntry("b.txt")], { auth: true, user: "admin" });
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.length).toBe(3);
    expect(cache.getCachedToken("/docs/b.txt", false)).toBe("tok-3");

    cache.invalidate();
    expect(cache.getCachedToken("/docs/b.txt", false)).toBeNull();
  });
});

describe("Ticket 05 Slice 2: Drag-out payloads, >100-entry readEntries pagination, and drop classification", () => {
  test("buildDragOutData sanitizes colons in DownloadURL, attaches cached ?token= to DownloadURL and multi-select text/uri-list, and sets application/x-dufs-entries", async () => {
    const transport: DufsTransport = {
      async request(url) {
        if (url.includes("report%3A2026.log")) return new Response("tok-report", { status: 200 });
        if (url.includes("logs/?tokengen")) return new Response("tok-logs", { status: 200 });
        return new Response("tok-other", { status: 200 });
      },
    };
    const client = new DufsClient({ uriPrefix: "/sub", transport });
    const cache = new TokenCache(client, { debounceMs: 5, ttlMs: 5000 });

    const fileEntry = makeEntry("report:2026.log", "File", 500);
    const dirEntry = makeEntry("logs", "Dir", 2);
    cache.schedulePrefetch("/work", [fileEntry, dirEntry], { auth: true, user: "admin" });
    await new Promise((r) => setTimeout(r, 30));

    // Single file with colon in filename
    const single = buildDragOutData({
      client,
      origin: "http://127.0.0.1:5000",
      dirHref: "/work",
      entries: [fileEntry],
      allowArchive: true,
      tokenCache: cache,
    });
    expect(JSON.parse(single.internalJson)).toEqual({
      origin: "http://127.0.0.1:5000",
      uriPrefix: "/sub/",
      sourceDir: "/work",
      entries: [
        {
          name: "report:2026.log",
          path_type: "File",
          downloadUrl: "http://127.0.0.1:5000/sub/work/report%3A2026.log?token=tok-report",
        },
      ],
    });
    expect(single.uriList).toBe("http://127.0.0.1:5000/sub/work/report%3A2026.log?token=tok-report\r\n");
    expect(single.mozUrl).toBe(
      "http://127.0.0.1:5000/sub/work/report%3A2026.log?token=tok-report\nreport:2026.log",
    );
    expect(single.downloadUrl).toBe(
      "text/plain:report_2026.log:http://127.0.0.1:5000/sub/work/report%3A2026.log?token=tok-report",
    );

    // Multi-selection omits DownloadURL (single-item Chromium limit), joins newline text/uri-list, and pairs url\ntitle in text/x-moz-url
    const multi = buildDragOutData({
      client,
      origin: "http://127.0.0.1:5000",
      dirHref: "/work",
      entries: [fileEntry, dirEntry],
      allowArchive: true,
      tokenCache: cache,
    });
    expect(multi.downloadUrl).toBeNull();
    expect(multi.uriList).toBe(
      "http://127.0.0.1:5000/sub/work/report%3A2026.log?token=tok-report\r\nhttp://127.0.0.1:5000/sub/work/logs/?zip&token=tok-logs\r\n",
    );
    expect(multi.mozUrl).toBe(
      "http://127.0.0.1:5000/sub/work/report%3A2026.log?token=tok-report\nreport:2026.log\n" +
        "http://127.0.0.1:5000/sub/work/logs/?zip&token=tok-logs\nlogs.zip",
    );

    // Single dir when allowArchive=false produces no DownloadURL, no mozUrl, and no dir URI
    const dirNoZip = buildDragOutData({
      client,
      origin: "http://127.0.0.1:5000",
      dirHref: "/work",
      entries: [dirEntry],
      allowArchive: false,
      tokenCache: cache,
    });
    expect(dirNoZip.downloadUrl).toBeNull();
    expect(dirNoZip.mozUrl).toBeNull();
    expect(dirNoZip.uriList).toBe("");
  });

  test("applyEntryDragStart registers URL MIME types before custom application/x-dufs-entries for Firefox Wayland multi-file drag-out", () => {
    const client = new DufsClient({
      uriPrefix: "/",
      transport: { async request() { return new Response("", { status: 200 }); } },
    });
    const order: string[] = [];
    const dt = {
      effectAllowed: "",
      setData(type: string) {
        order.push(type);
      },
    };
    applyEntryDragStart({ dataTransfer: dt } as unknown as React.DragEvent, {
      client,
      dirHref: "/work",
      entries: [makeEntry("a.txt"), makeEntry("b.txt")],
      allowArchive: true,
    });

    expect(dt.effectAllowed).toBe("copyMove");
    expect(order).toEqual(["text/x-moz-url", "text/uri-list", "text/plain", DUFS_DRAG_MIME]);
  });

  test("readAllDirectoryEntries loops until empty batch (100 + 100 + 35 = 235 entries)", async () => {
    const batches = [
      Array.from({ length: 100 }, (_, i) => ({ isFile: true, isDirectory: false, name: `f-${i}` })),
      Array.from({ length: 100 }, (_, i) => ({ isFile: true, isDirectory: false, name: `f-${100 + i}` })),
      Array.from({ length: 35 }, (_, i) => ({ isFile: true, isDirectory: false, name: `f-${200 + i}` })),
      [],
    ];
    let idx = 0;
    const reader = {
      readEntries(cb: (entries: Array<{ isFile: boolean; isDirectory: boolean; name: string }>) => void) {
        cb(batches[idx++] ?? []);
      },
    };
    const collected = await readAllDirectoryEntries(reader as unknown as FileSystemDirectoryReader);
    expect(collected.length).toBe(235);
    expect(collected[0].name).toBe("f-0");
    expect(collected[234].name).toBe("f-234");
  });

  test("collectDroppedFiles handles nested dirs (>100 files), synthetic null webkitGetAsEntry fallback, pure link ignore, and internal drag suppression", async () => {
    // 1. Internal drag suppresses OS upload collection
    const internalResult = await collectDroppedFiles({
      types: [DUFS_DRAG_MIME, "text/uri-list"],
      items: [],
      files: [new File(["x"], "x.txt")],
    } as unknown as DataTransfer);
    expect(internalResult.files).toEqual([]);
    expect(internalResult.emptyDirs).toEqual([]);

    // 2. Synthetic DataTransfer where webkitGetAsEntry() returns null -> falls back to dataTransfer.files
    const syntheticFile = new File(["hello"], "synth.txt", { type: "text/plain" });
    const syntheticResult = await collectDroppedFiles({
      types: ["Files"],
      items: [{ kind: "file", webkitGetAsEntry: () => null }],
      files: [syntheticFile],
    } as unknown as DataTransfer);
    expect(syntheticResult.files).toEqual([{ file: syntheticFile, relativePath: "synth.txt" }]);

    // 3. Pure link/text self-drop (no files, no entries) -> empty
    const linkSelfDrop = await collectDroppedFiles({
      types: ["text/uri-list", "text/plain"],
      items: [{ kind: "string", webkitGetAsEntry: () => null }],
      files: [],
    } as unknown as DataTransfer);
    expect(linkSelfDrop.files).toEqual([]);
    expect(linkSelfDrop.emptyDirs).toEqual([]);

    // 4. Nested directory with 235 files + empty subdir
    const allFiles = Array.from({ length: 235 }, (_, i) => {
      const f = new File([`body-${i}`], `f-${i}.txt`);
      return {
        isFile: true,
        isDirectory: false,
        name: f.name,
        file: (cb: (file: File) => void) => cb(f),
      };
    });
    const emptySub = {
      isFile: false,
      isDirectory: true,
      name: "empty-sub",
      createReader: () => ({
        readEntries: (cb: (entries: unknown[]) => void) => cb([]),
      }),
    };
    const rootChildren = [...allFiles, emptySub];
    let offset = 0;
    const rootDirEntry = {
      isFile: false,
      isDirectory: true,
      name: "bundle",
      createReader: () => ({
        readEntries: (cb: (entries: unknown[]) => void) => {
          const slice = rootChildren.slice(offset, offset + 100);
          offset += 100;
          cb(slice);
        },
      }),
    };
    const dirResult = await collectDroppedFiles({
      types: ["Files"],
      items: [{ kind: "file", webkitGetAsEntry: () => rootDirEntry }],
      files: [],
    } as unknown as DataTransfer);
    expect(dirResult.files.length).toBe(235);
    expect(dirResult.files[0].relativePath).toBe("bundle/f-0.txt");
    expect(dirResult.files[234].relativePath).toBe("bundle/f-234.txt");
    expect(dirResult.emptyDirs).toEqual(["bundle/empty-sub"]);
  });

  test("executeInternalDrop treats same-folder drop as no-op and delegates folder MOVE or Ctrl+COPY", async () => {
    const requests: Array<{ method: string; url: string; headers?: HeadersInit }> = [];
    const transport: DufsTransport = {
      async request(url, init) {
        const method = init?.method ?? "GET";
        requests.push({ method, url, headers: init?.headers });
        if (method === "GET" && url === "/dest/?json") {
          return new Response(
            JSON.stringify({
              href: "/dest",
              kind: "Index",
              uri_prefix: "/",
              allow_upload: true,
              allow_delete: true,
              allow_search: true,
              allow_archive: true,
              dir_exists: true,
              auth: false,
              user: null,
              paths: [],
            }),
            { status: 200 },
          );
        }
        return new Response("", { status: 201 });
      },
    };
    const client = new DufsClient({ uriPrefix: "/", transport });
    const rawPayload = JSON.stringify({
      sourceDir: "/src",
      entries: [makeEntry("notes.txt", "File")],
    });

    // Dropping on same folder /src is a no-op
    const noopRes = await executeInternalDrop({
      client,
      rawPayload,
      destDir: "/src",
      copyModifier: false,
      sourceEntriesLookup: [makeEntry("notes.txt", "File")],
      resolveConflict: async () => ({ action: "skip", applyToAll: false }),
    });
    expect(noopRes).toEqual({ handled: true, noOp: true, completed: 0, skipped: 0, mode: "cut" });
    expect(requests.length).toBe(0);

    // Dropping on /dest performs MOVE
    const moveRes = await executeInternalDrop({
      client,
      rawPayload,
      destDir: "/dest",
      copyModifier: false,
      sourceEntriesLookup: [makeEntry("notes.txt", "File")],
      resolveConflict: async () => ({ action: "skip", applyToAll: false }),
    });
    expect(moveRes).toEqual({ handled: true, noOp: false, completed: 1, skipped: 0, mode: "cut" });
    expect(requests.some((r) => r.method === "MOVE" && r.url === "/src/notes.txt")).toBe(true);
  });

  test("cross-instance DnD: detects origin/uriPrefix mismatch, allows cross-window folder drops, parses remote URLs, and fetches cross-origin files/folders with CORS guidance", async () => {
    clearActiveLocalDrag();
    const sameOrigin = parseInternalDragPayload(
      JSON.stringify({
        origin: "http://127.0.0.1:5000",
        uriPrefix: "/",
        sourceDir: "/a",
        entries: [{ name: "hello.txt", path_type: "File", downloadUrl: "http://127.0.0.1:5000/a/hello.txt" }],
      }),
    )!;
    expect(isSameInstanceDragPayload(sameOrigin, "http://127.0.0.1:5000", "/")).toBe(true);
    expect(isSameInstanceDragPayload(sameOrigin, "http://127.0.0.1:5001", "/")).toBe(false);
    expect(isSameInstanceDragPayload(sameOrigin, "http://127.0.0.1:5000", "/sub/")).toBe(false);

    // Cross-window drag (no activeLocalDragDir) onto current dir is allowed (not blocked as same-dir move)
    const dt = { types: [DUFS_DRAG_MIME], dropEffect: "" };
    let highlighted = false;
    const handlers = createFolderDropHandlers({
      destDir: "/dest",
      onHighlight: (active) => {
        highlighted = active;
      },
      onDropOnDir: () => {},
    });
    handlers.onDragOver({
      preventDefault() {},
      stopPropagation() {},
      ctrlKey: false,
      altKey: false,
      dataTransfer: dt,
    } as unknown as React.DragEvent);
    expect(dt.dropEffect).toBe("move");
    expect(highlighted).toBe(true);

    // extractDroppedRemoteUrls prefers text/x-moz-url titles (sanitizing path separators) and falls back to text/uri-list
    const mozUrls = extractDroppedRemoteUrls({
      getData(type: string) {
        if (type === "text/x-moz-url") {
          return "http://127.0.0.1:5000/a/foo.txt\n../evil/foo.txt\nhttp://127.0.0.1:5000/a/sub/?zip\nsub.zip";
        }
        return "";
      },
    });
    expect(mozUrls).toEqual([
      { url: "http://127.0.0.1:5000/a/foo.txt", fileName: ".._evil_foo.txt" },
      { url: "http://127.0.0.1:5000/a/sub/?zip", fileName: "sub.zip" },
    ]);

    const uriOnly = extractDroppedRemoteUrls({
      getData(type: string) {
        if (type === "text/uri-list") {
          return "# comment\r\nhttp://127.0.0.1:5000/a/hello%20world.txt\r\n";
        }
        return "";
      },
    });
    expect(uriOnly).toEqual([{ url: "http://127.0.0.1:5000/a/hello%20world.txt", fileName: "hello world.txt" }]);

    // collectCrossInstanceDropFiles recursively fetches files + folders from remote dufs
    const remotePayload = parseInternalDragPayload(
      JSON.stringify({
        origin: "http://127.0.0.1:5000",
        uriPrefix: "/",
        sourceDir: "/src",
        entries: [
          { name: "doc.txt", path_type: "File", downloadUrl: "http://127.0.0.1:5000/src/doc.txt" },
          { name: "bundle", path_type: "Dir", downloadUrl: "http://127.0.0.1:5000/src/bundle/?zip" },
        ],
      }),
    )!;
    const mockFetch = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u === "http://127.0.0.1:5000/src/doc.txt") return new Response("doc-body", { status: 200 });
      if (u === "http://127.0.0.1:5000/src/bundle/?json") {
        return new Response(
          JSON.stringify({
            paths: [
              { name: "inside.txt", path_type: "File" },
              { name: "empty", path_type: "Dir" },
            ],
          }),
          { status: 200 },
        );
      }
      if (u === "http://127.0.0.1:5000/src/bundle/inside.txt") return new Response("inside-body", { status: 200 });
      if (u === "http://127.0.0.1:5000/src/bundle/empty/?json") {
        return new Response(JSON.stringify({ paths: [] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const collected = await collectCrossInstanceDropFiles({ payload: remotePayload, fetchImpl: mockFetch });
    expect(collected.files.map((f) => f.relativePath)).toEqual(["doc.txt", "bundle/inside.txt"]);
    expect(await collected.files[0].file.text()).toBe("doc-body");
    expect(await collected.files[1].file.text()).toBe("inside-body");
    expect(collected.emptyDirs).toEqual(["bundle/empty"]);

    // Partial folder traversal hitting 401 on a nested subdir discards partial files and falls back cleanly to ?zip
    const partialAuthPayload = parseInternalDragPayload(
      JSON.stringify({
        origin: "http://127.0.0.1:5000",
        uriPrefix: "/",
        sourceDir: "/src",
        entries: [{ name: "restricted", path_type: "Dir", downloadUrl: "http://127.0.0.1:5000/src/restricted/?zip&token=t1" }],
      }),
    )!;
    const partialAuthFetch = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u === "http://127.0.0.1:5000/src/restricted/?json") {
        return new Response(
          JSON.stringify({
            paths: [
              { name: "public.txt", path_type: "File" },
              { name: "secret", path_type: "Dir" },
            ],
          }),
          { status: 200 },
        );
      }
      if (u === "http://127.0.0.1:5000/src/restricted/public.txt") return new Response("pub", { status: 200 });
      if (u === "http://127.0.0.1:5000/src/restricted/secret/?json") return new Response("Unauthorized", { status: 401 });
      if (u === "http://127.0.0.1:5000/src/restricted/?zip&token=t1") return new Response("ZIPDATA", { status: 200 });
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    const fallbackZip = await collectCrossInstanceDropFiles({ payload: partialAuthPayload, fetchImpl: partialAuthFetch });
    expect(fallbackZip.files.map((f) => f.relativePath)).toEqual(["restricted.zip"]);

    // Cyclic SymlinkDir stops at depth guard instead of infinite recursion
    const cyclicPayload = parseInternalDragPayload(
      JSON.stringify({
        origin: "http://127.0.0.1:5000",
        uriPrefix: "/",
        sourceDir: "/src",
        entries: [{ name: "loop", path_type: "SymlinkDir", downloadUrl: null }],
      }),
    )!;
    const cyclicFetch = (async () =>
      new Response(JSON.stringify({ paths: [{ name: "loop", path_type: "SymlinkDir" }] }), { status: 200 })) as typeof fetch;
    await expect(
      collectCrossInstanceDropFiles({ payload: cyclicPayload, fetchImpl: cyclicFetch }),
    ).rejects.toThrow("maximum nesting depth");

    // CORS TypeError produces actionable --enable-cors guidance
    const corsFailFetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    await expect(
      collectCrossInstanceDropFiles({ payload: remotePayload, fetchImpl: corsFailFetch }),
    ).rejects.toThrow("--enable-cors");
  });
});

describe("Ticket 05 Slice 3: TransferQueue resumable HEAD+PATCH, concurrency 2, SpeedMeter, and upload conflict pre-flight", () => {
  test("fails a 30 MB upload at byte 22_000_000, inspects HEAD Content-Length, and retries with PATCH X-Update-Range: append (8_000_000 bytes)", async () => {
    const calls: Array<{ method: string; url: string; headers?: Record<string, string>; bodySize?: number }> = [];
    let failFirstPut = true;

    const transport: TransferTransport = {
      async head(url) {
        calls.push({ method: "HEAD", url });
        return { status: 200, contentLength: 22_000_000 };
      },
      upload(opts) {
        calls.push({
          method: opts.method,
          url: opts.url,
          headers: opts.headers,
          bodySize: opts.body.size,
        });
        let aborted = false;
        const promise = new Promise<{ status: number; errorCode: string | null; statusText: string }>((resolve, reject) => {
          setTimeout(() => {
            if (aborted) {
              reject(new DOMException("Aborted", "AbortError"));
              return;
            }
            if (opts.method === "PUT" && failFirstPut) {
              failFirstPut = false;
              opts.onProgress(22_000_000, opts.body.size);
              reject(new Error("Simulated network drop at 22 MB"));
              return;
            }
            opts.onProgress(opts.body.size, opts.body.size);
            resolve({ status: opts.method === "PATCH" ? 204 : 201, errorCode: null, statusText: "OK" });
          }, 5);
        });
        return {
          abort: () => {
            aborted = true;
          },
          promise,
        };
      },
    };

    const client = new DufsClient({ uriPrefix: "/" });
    const settledDirs: string[] = [];
    const queue = new TransferQueue(client, {
      transport,
      concurrency: 2,
      onDirectorySettled: (dir) => settledDirs.push(dir),
    });

    const bigFile = new File([new Uint8Array(30_000_000)], "weights.safetensors");
    const [id] = queue.enqueue([{ file: bigFile, destDir: "/models", relativePath: "weights.safetensors" }]);

    // Wait for first PUT to fail
    await new Promise<void>((resolve) => {
      const check = () => {
        const item = queue.getSnapshot().items.find((it) => it.id === id);
        if (item?.status === "failed") resolve();
        else setTimeout(check, 5);
      };
      check();
    });

    const failedItem = queue.getSnapshot().items.find((it) => it.id === id)!;
    expect(failedItem.uploadedBytes).toBe(22_000_000);
    expect(failedItem.error).toContain("Simulated network drop");

    // Retry -> must call HEAD, get 22_000_000, then send PATCH with X-Update-Range: append and body size 8_000_000
    await queue.retry(id);

    await new Promise<void>((resolve) => {
      const check = () => {
        const item = queue.getSnapshot().items.find((it) => it.id === id);
        if (item?.status === "completed") resolve();
        else setTimeout(check, 5);
      };
      check();
    });

    expect(calls).toEqual([
      { method: "PUT", url: "/models/weights.safetensors", headers: undefined, bodySize: 30_000_000 },
      { method: "HEAD", url: "/models/weights.safetensors" },
      {
        method: "PATCH",
        url: "/models/weights.safetensors",
        headers: { "X-Update-Range": "append" },
        bodySize: 8_000_000,
      },
    ]);
    expect(queue.getSnapshot().items[0].uploadedBytes).toBe(30_000_000);
    expect(settledDirs).toEqual(["/models"]);
  });

  test("enforces concurrency limit 2 and computes curl-style 6-sample/5s smoothed speed", async () => {
    let activeNow = 0;
    let maxActive = 0;
    const transport: TransferTransport = {
      async head() {
        return { status: 404, contentLength: null };
      },
      upload(opts) {
        activeNow++;
        maxActive = Math.max(maxActive, activeNow);
        const promise = new Promise<{ status: number; errorCode: string | null; statusText: string }>((resolve) => {
          setTimeout(() => {
            activeNow--;
            opts.onProgress(opts.body.size, opts.body.size);
            resolve({ status: 201, errorCode: null, statusText: "Created" });
          }, 25);
        });
        return { abort: () => {}, promise };
      },
    };

    const queue = new TransferQueue(new DufsClient({ uriPrefix: "/" }), { transport, concurrency: 2 });
    queue.enqueue([
      { file: new File(["a"], "a.txt"), destDir: "/", relativePath: "a.txt" },
      { file: new File(["b"], "b.txt"), destDir: "/", relativePath: "b.txt" },
      { file: new File(["c"], "c.txt"), destDir: "/", relativePath: "c.txt" },
      { file: new File(["d"], "d.txt"), destDir: "/", relativePath: "d.txt" },
    ]);

    expect(queue.getSnapshot().activeAndQueuedCount).toBe(4);
    await new Promise<void>((resolve) => {
      const check = () => {
        if (queue.getSnapshot().activeAndQueuedCount === 0) resolve();
        else setTimeout(check, 10);
      };
      check();
    });
    expect(maxActive).toBe(2);

    // Curl-style SpeedMeter: 1s sample interval, 6-record ring buffer (5-second window)
    const meter = new SpeedMeter();
    meter.record(1000, 1_000_000);
    meter.record(2000, 3_000_000);
    meter.record(3000, 5_000_000);
    expect(Math.round(meter.speedBytesPerSec)).toBe(Math.round(5_000_000 / 3));
    // Sub-second sample ignored
    meter.record(3500, 9_000_000);
    expect(Math.round(meter.speedBytesPerSec)).toBe(Math.round(5_000_000 / 3));
    // Advancing past 6 samples drops oldest from 5s window
    meter.record(4000, 6_000_000);
    meter.record(5000, 7_000_000);
    meter.record(6000, 11_000_000); // window now [t=1000..6000] -> delta 10_000_000 over 5s = 2_000_000 B/s
    expect(Math.round(meter.speedBytesPerSec)).toBe(2_000_000);
  });

  test("prepareUploadPlan resolves file and folder collisions with ConflictResolver (Keep Both, Skip, Overwrite)", async () => {
    const requests: Array<{ method: string; url: string }> = [];
    const transport: DufsTransport = {
      async request(url, init) {
        const method = init?.method ?? "GET";
        requests.push({ method, url });
        if (method === "GET" && url === "/dest/?json") {
          return new Response(
            JSON.stringify({
              href: "/dest",
              kind: "Index",
              uri_prefix: "/",
              allow_upload: true,
              allow_delete: true,
              allow_search: true,
              allow_archive: true,
              dir_exists: true,
              auth: false,
              user: null,
              paths: [makeEntry("dup.txt", "File"), makeEntry("bundle", "Dir")],
            }),
            { status: 200 },
          );
        }
        return new Response("", { status: 204 });
      },
    };
    const client = new DufsClient({ uriPrefix: "/", transport });

    const plan = await prepareUploadPlan({
      client,
      destDir: "/dest",
      files: [
        { file: new File(["1"], "dup.txt"), relativePath: "dup.txt" },
        { file: new File(["2"], "a.txt"), relativePath: "bundle/a.txt" },
        { file: new File(["3"], "fresh.txt"), relativePath: "fresh.txt" },
      ],
      emptyDirs: ["bundle/empty"],
      resolveConflict: async (prompt) => {
        if (prompt.sourceName === "dup.txt") return { action: "keep-both", applyToAll: false };
        return { action: "keep-both", applyToAll: false };
      },
    });

    expect(plan.files.map((f) => f.relativePath)).toEqual(["dup (1).txt", "bundle (1)/a.txt", "fresh.txt"]);
    expect(plan.emptyDirs).toEqual(["bundle (1)/empty"]);

    // Overwrite must DELETE the existing file upfront so paused/retried PUT never appends onto stale old bytes
    await prepareUploadPlan({
      client,
      destDir: "/dest",
      files: [{ file: new File(["new"], "dup.txt"), relativePath: "dup.txt" }],
      resolveConflict: async () => ({ action: "overwrite", applyToAll: false }),
    });
    expect(requests.some((r) => r.method === "DELETE" && r.url === "/dest/dup.txt")).toBe(true);
  });

  test("shouldAutoCollapseTransferDrawer collapses only when all items finish without errors or pauses", () => {
    const item = (status: TransferQueueSnapshot["items"][number]["status"]) => ({
      id: `tx-${status}`,
      name: "a.bin",
      relativePath: "a.bin",
      destDir: "/",
      url: "/a.bin",
      status,
      totalBytes: 10,
      uploadedBytes: status === "completed" ? 10 : 5,
      uploadOffset: 0,
      speedBytesPerSec: 0,
      etaSeconds: null,
      error: status === "failed" ? "boom" : null,
    });
    const snap = (statuses: Array<TransferQueueSnapshot["items"][number]["status"]>): TransferQueueSnapshot => ({
      items: statuses.map(item),
      activeCount: statuses.filter((s) => s === "uploading").length,
      queuedCount: statuses.filter((s) => s === "queued").length,
      activeAndQueuedCount: statuses.filter((s) => s === "uploading" || s === "queued").length,
      completedCount: statuses.filter((s) => s === "completed").length,
      failedCount: statuses.filter((s) => s === "failed").length,
      totalSpeedBytesPerSec: 0,
      overallEtaSeconds: null,
    });

    expect(shouldAutoCollapseTransferDrawer(snap([]))).toBe(false);
    expect(shouldAutoCollapseTransferDrawer(snap(["uploading"]))).toBe(false);
    expect(shouldAutoCollapseTransferDrawer(snap(["completed", "queued"]))).toBe(false);
    expect(shouldAutoCollapseTransferDrawer(snap(["completed", "failed"]))).toBe(false);
    expect(shouldAutoCollapseTransferDrawer(snap(["completed", "paused"]))).toBe(false);
    expect(shouldAutoCollapseTransferDrawer(snap(["completed", "completed"]))).toBe(true);
    expect(shouldAutoCollapseTransferDrawer(snap(["completed", "cancelled"]))).toBe(true);
  });
});


