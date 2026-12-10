import { describe, expect, test } from "bun:test";
import {
  DufsClient,
  type DufsTransport,
  type Entry,
} from "../../src/api/dufsClient";
import {
  classifyEntryPreview,
  formatPrettyJson,
  getHighlightLanguage,
  isEditableCandidate,
  parseCsvRows,
  parseJsonlRecords,
} from "../../src/preview/fileClassify";
import { PreviewEngine, SLICE_BYTES } from "../../src/preview/PreviewEngine";
import { applyIndentEdit } from "../../src/editor/editorUtils";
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

describe("Slice 1: fileClassify, structured parsers, and editability rules", () => {
  test("classifies files, directories, and extensionless text files accurately", () => {
    expect(classifyEntryPreview(makeEntry({ path_type: "Dir", name: "checkpoints" }))).toBe("directory");
    expect(classifyEntryPreview(makeEntry({ name: "README.md" }))).toBe("markdown");
    expect(classifyEntryPreview(makeEntry({ name: "metrics.json" }))).toBe("json");
    expect(classifyEntryPreview(makeEntry({ name: "events.jsonl" }))).toBe("jsonl");
    expect(classifyEntryPreview(makeEntry({ name: "shards.csv" }))).toBe("csv");
    expect(classifyEntryPreview(makeEntry({ name: "shards.tsv" }))).toBe("csv");
    expect(classifyEntryPreview(makeEntry({ name: "train-worker-0.log" }))).toBe("code");
    expect(classifyEntryPreview(makeEntry({ name: "Dockerfile" }))).toBe("code");
    expect(classifyEntryPreview(makeEntry({ name: "plot.png" }))).toBe("image");
    expect(classifyEntryPreview(makeEntry({ name: "demo.mp4" }))).toBe("video");
    expect(classifyEntryPreview(makeEntry({ name: "clip.mp3" }))).toBe("audio");
    expect(classifyEntryPreview(makeEntry({ name: "paper.pdf" }))).toBe("pdf");
    expect(classifyEntryPreview(makeEntry({ name: "weights.safetensors" }))).toBe("binary");
    expect(classifyEntryPreview(makeEntry({ name: "mystery.dat" }))).toBe("unknown");

    expect(getHighlightLanguage("server.ts")).toBe("typescript");
    expect(getHighlightLanguage("config.yaml")).toBe("yaml");
    expect(getHighlightLanguage("Makefile")).toBe("makefile");
  });

  test("enforces 4 MB limit and allow_upload + allow_delete for editability", () => {
    expect(isEditableCandidate(makeEntry({ name: "notes.md", size: 1024 }))).toBe(true);
    expect(isEditableCandidate(makeEntry({ name: "huge.txt", size: 4 * 1024 * 1024 + 1 }))).toBe(false);
    expect(isEditableCandidate(makeEntry({ name: "ro.txt", allow_upload: false, allow_delete: false }))).toBe(false);
    expect(isEditableCandidate(makeEntry({ name: "append-only.txt", size: 100, allow_upload: true, allow_delete: false }))).toBe(false);
    expect(isEditableCandidate(makeEntry({ name: "empty-append.txt", size: 0, allow_upload: true, allow_delete: false }))).toBe(false);
    expect(isEditableCandidate(makeEntry({ name: "mystery.dat", size: 100 }), false)).toBe(false);
    expect(isEditableCandidate(makeEntry({ name: "mystery.dat", size: 100 }), true)).toBe(true);
    expect(isEditableCandidate(makeEntry({ name: "photo.png", size: 500 }))).toBe(false);
    expect(isEditableCandidate(makeEntry({ path_type: "Dir", name: "sub" }))).toBe(false);
  });

  test("parses CSV/TSV with quoted fields and pretty-prints JSON/JSONL safely", () => {
    const csv = 'name,note,score\n"alpha, 1","quoted ""ok""",9.5\nbeta,plain,8.0\n';
    expect(parseCsvRows(csv, ",")).toEqual([
      ["name", "note", "score"],
      ["alpha, 1", 'quoted "ok"', "9.5"],
      ["beta", "plain", "8.0"],
    ]);

    const tsv = "col1\tcol2\n1\t2\n";
    expect(parseCsvRows(tsv, "\t")).toEqual([
      ["col1", "col2"],
      ["1", "2"],
    ]);

    expect(formatPrettyJson('{"a":1,"b":[2,3]}')).toEqual({
      valid: true,
      formatted: '{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}',
    });
    expect(formatPrettyJson('{"truncated":')).toEqual({
      valid: false,
      formatted: '{"truncated":',
    });

    const jsonl = parseJsonlRecords('{"step":1}\n{"step":2}\n{"partial":', false, true);
    expect(jsonl.rows.length).toBe(3);
    expect(jsonl.rows[0]).toEqual({ line: 1, value: { step: 1 }, raw: '{"step":1}', error: false });
    expect(jsonl.rows[2].error).toBe(true);
  });
});

describe("Slice 2: statEntry RawPathItem normalization, UTF-16 text probe, and store in-place entry update", () => {
  test("statEntry normalizes dufs 0.47.0 RawPathItem JSON against parent permissions and WorkbenchStore updates entry in place", async () => {
    const transport: DufsTransport = {
      async request(url) {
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
                { path_type: "File", name: "config.yaml", mtime: 1000, size: 10, etag: '"v1"' },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url === "/sub/runs/config.yaml?json") {
          return new Response(
            JSON.stringify({
              path_type: "File",
              name: "config.yaml",
              mtime: 2500,
              size: 48,
              etag: '"v2"',
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      },
    };

    const client = new DufsClient({ uriPrefix: "/sub/", transport });
    const store = new WorkbenchStore({ client, pushHistory: () => {} });
    await store.navigateTo("/runs", { pushHistory: false });
    store.selectSingle("config.yaml");

    const updated = await client.statEntry("/runs/config.yaml", {
      allow_upload: store.getState().directory.allow_upload,
      allow_delete: store.getState().directory.allow_delete,
    });
    expect(updated).toEqual({
      path_type: "File",
      name: "config.yaml",
      mtime: 2500,
      size: 48,
      etag: '"v2"',
      allow_upload: true,
      allow_delete: true,
      readonly_descendant: false,
    });

    store.updateEntryMetadata(updated);
    expect(store.getState().directory.paths[0].size).toBe(48);
    expect(store.getState().directory.paths[0].mtime).toBe(2500);
    expect([...store.getState().selection.selectedNames]).toEqual(["config.yaml"]);
  });

  test("fetchPreviewSlice treats UTF-16 LE BOM as text instead of binary", async () => {
    const utf16Bytes = new Uint8Array([0xff, 0xfe, 0x48, 0x00, 0x69, 0x00]); // BOM + "Hi"
    const transport: DufsTransport = {
      async request() {
        return new Response(utf16Bytes, {
          status: 206,
          headers: {
            "content-type": "application/octet-stream",
            "content-range": "bytes 0-5/6",
          },
        });
      },
    };
    const client = new DufsClient({ transport });
    const slice = await client.fetchPreviewSlice("/note.txt", { mode: "head" });
    expect(slice.isBinary).toBe(false);
    expect(slice.text).toBe("Hi");
  });
});

describe("Slice 3: PreviewEngine 64 KB Range slices, 0-byte guard, AbortController, and ?hash", () => {
  test("loads head 64 KB, appends next 64 KB, switches to tail 64 KB, and skips network for 0-byte files", async () => {
    const calls: Array<{ url: string; range: string | null }> = [];
    const total = 200_000;
    const transport: DufsTransport = {
      async request(url, init) {
        const headers = new Headers(init?.headers);
        const range = headers.get("Range");
        calls.push({ url, range });
        if (url.endsWith("?hash")) {
          return new Response("deadbeef01234567", { status: 200 });
        }
        const m = /^bytes=(\d+)-(\d+)$/.exec(range ?? "");
        const start = m ? Number(m[1]) : 0;
        const end = m ? Math.min(total - 1, Number(m[2])) : total - 1;
        const body = start === 0 ? `HEAD:${start}-${end}` : start > 100_000 ? `TAIL:${start}-${end}` : `NEXT:${start}-${end}`;
        return new Response(body, {
          status: 206,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "content-range": `bytes ${start}-${end}/${total}`,
          },
        });
      },
    };

    const client = new DufsClient({ transport });
    const engine = new PreviewEngine(client);

    // 0-byte file makes zero network requests
    const zeroSlice = await engine.loadInitialSlice("/empty.log", makeEntry({ name: "empty.log", size: 0 }));
    expect(calls.length).toBe(0);
    expect(zeroSlice.mode).toBe("full");
    expect(zeroSlice.text).toBe("");

    // Large file loads head 64 KB
    const logEntry = makeEntry({ name: "train.log", size: total });
    const head = await engine.loadInitialSlice("/train.log", logEntry, "head");
    expect(calls[0].range).toBe(`bytes=0-${SLICE_BYTES - 1}`);
    expect(head.mode).toBe("head");
    expect(head.start).toBe(0);
    expect(head.end).toBe(SLICE_BYTES - 1);
    expect(head.text).toBe(`HEAD:0-${SLICE_BYTES - 1}`);

    // Load More appends next 64 KB
    const more = await engine.loadMore("/train.log", logEntry, head);
    expect(calls[1].range).toBe(`bytes=${SLICE_BYTES}-${SLICE_BYTES * 2 - 1}`);
    expect(more.start).toBe(0);
    expect(more.end).toBe(SLICE_BYTES * 2 - 1);
    expect(more.text).toContain(`HEAD:0-${SLICE_BYTES - 1}`);
    expect(more.text).toContain(`NEXT:${SLICE_BYTES}-${SLICE_BYTES * 2 - 1}`);

    // Tail 64 KB requests final 65536 bytes
    const tail = await engine.loadInitialSlice("/train.log", logEntry, "tail");
    expect(calls[2].range).toBe(`bytes=${total - SLICE_BYTES}-${total - 1}`);
    expect(tail.mode).toBe("tail");
    expect(tail.text).toBe(`TAIL:${total - SLICE_BYTES}-${total - 1}`);

    // SHA-256 caching + hash-disabled handling
    const hash1 = await engine.computeHash("/train.log", logEntry);
    const hash2 = await engine.computeHash("/train.log", logEntry);
    expect(hash1).toBe("deadbeef01234567");
    expect(hash2).toBe("deadbeef01234567");
    expect(calls.filter((c) => c.url.endsWith("?hash")).length).toBe(1);
  });

  test("cancels previous in-flight slice request via AbortController when selection changes", async () => {
    const signals: AbortSignal[] = [];
    const transport: DufsTransport = {
      request(_url, init) {
        const signal = init!.signal!;
        signals.push(signal);
        return new Promise<Response>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      },
    };
    const engine = new PreviewEngine(new DufsClient({ transport }));
    const p1 = engine.loadInitialSlice("/a.log", makeEntry({ name: "a.log", size: 100_000 })).catch((e) => e);
    const p2 = engine.loadInitialSlice("/b.log", makeEntry({ name: "b.log", size: 100_000 })).catch((e) => e);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    engine.abortActive();
    expect(signals[1].aborted).toBe(true);
    expect((await p1).name).toBe("AbortError");
    expect((await p2).name).toBe("AbortError");
  });

  test("preserves multi-byte UTF-8 characters split across the 64 KiB Load More Range boundary", async () => {
    const prefix = new Uint8Array(SLICE_BYTES - 2).fill(0x61); // 'a' * 65534
    const emoji = new TextEncoder().encode("🚀ok"); // 4-byte UTF-8 split at byte 2!
    const full = new Uint8Array(prefix.length + emoji.length);
    full.set(prefix, 0);
    full.set(emoji, prefix.length);

    const transport: DufsTransport = {
      async request(_url, init) {
        const range = new Headers(init?.headers).get("Range") ?? "";
        const m = /^bytes=(\d+)-(\d+)$/.exec(range);
        const start = Number(m![1]);
        const end = Math.min(full.length - 1, Number(m![2]));
        return new Response(full.slice(start, end + 1), {
          status: 206,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "content-range": `bytes ${start}-${end}/${full.length}`,
          },
        });
      },
    };

    const engine = new PreviewEngine(new DufsClient({ transport }));
    const entry = makeEntry({ name: "split.txt", size: full.length });
    const head = await engine.loadInitialSlice("/split.txt", entry, "head");
    const merged = await engine.loadMore("/split.txt", entry, head);
    expect(merged.text.endsWith("🚀ok")).toBe(true);
    expect(merged.text).not.toContain("\uFFFD");
  });
});

describe("Slice 4: Editor Tab/Shift+Tab 2-space indentation helper", () => {
  test("inserts 2 spaces at collapsed caret and indents/outdents multi-line selections", () => {
    // Collapsed caret
    expect(applyIndentEdit("alpha\nbeta", 2, 2, false)).toEqual({
      value: "al  pha\nbeta",
      selectionStart: 4,
      selectionEnd: 4,
    });

    // Multi-line Tab indent across lines 1..2
    const indentMulti = applyIndentEdit("line1\nline2\nline3", 2, 9, false);
    expect(indentMulti).toEqual({
      value: "  line1\n  line2\nline3",
      selectionStart: 4,
      selectionEnd: 13,
    });

    // Multi-line Shift+Tab outdent (removes up to 2 spaces per selected line)
    const outdentMulti = applyIndentEdit("  line1\n line2\nline3", 4, 13, true);
    expect(outdentMulti).toEqual({
      value: "line1\nline2\nline3",
      selectionStart: 2,
      selectionEnd: 10,
    });
  });
});
