import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  DIST_DIR,
  SCRATCH_E2E_DIR,
  launchChromeSession,
  startDufsServer,
  type ChromeSession,
  type DufsInstance,
} from "./harness";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const MINIMAL_PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

async function readPreviewScrollMetrics(chrome: ChromeSession, selector: string) {
  return chrome.evalJs<{
    scrollTop: number;
    clientH: number;
    scrollH: number;
    clientW: number;
    scrollW: number;
    bottomVisible: boolean;
    scrolledLeft: number;
  }>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const stage = document.querySelector('[data-testid="preview-stage"]');
    if (!el || !stage) return { scrollTop: 0, clientH: 0, scrollH: 0, clientW: 0, scrollW: 0, bottomVisible: false, scrolledLeft: 0 };
    el.scrollLeft = 120;
    const r = el.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    return {
      scrollTop: el.scrollTop,
      clientH: el.clientHeight,
      scrollH: el.scrollHeight,
      clientW: el.clientWidth,
      scrollW: el.scrollWidth,
      bottomVisible: r.bottom <= sr.bottom + 1 && r.bottom <= window.innerHeight,
      scrolledLeft: el.scrollLeft,
    };
  })()`);
}

describe("Ticket 03 E2E: Inspector, 64 KB Range slices, Quick Look, structured views, and EditorSurface", () => {
  let fixtureDir: string;
  let noHashDir: string;
  let dufs: DufsInstance;
  let dufsNoHash: DufsInstance;
  let chrome: ChromeSession;
  let expectedNoteSha256: string;

  beforeAll(async () => {
    if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
      throw new Error("dist/index.html missing — run `bun run build` before E2E tests");
    }

    fs.mkdirSync(SCRATCH_E2E_DIR, { recursive: true });
    fixtureDir = fs.mkdtempSync(path.join(SCRATCH_E2E_DIR, "fixture-03-"));
    noHashDir = fs.mkdtempSync(path.join(SCRATCH_E2E_DIR, "fixture-03-nohash-"));

    // README with safe Markdown, a wide 1440x900 image (must fit container), + XSS payloads that DOMPurify must strip
    fs.writeFileSync(
      path.join(fixtureDir, "wide-banner.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><rect width="1440" height="900" fill="#2563eb"/></svg>',
    );
    fs.writeFileSync(
      path.join(fixtureDir, "README.md"),
      '# Project Notes\n\n![Wide banner](wide-banner.svg)\n\n<img src="x" onerror="window.__xssImgFired=true">\n<script>window.__xssScriptFired=true;</script>\n\n- Alpha\n- Beta\n',
    );

    // 5 MB multi-line .log file with distinct HEAD and TAIL markers
    const lineChunk = "2026-12-09T21:00:00Z INFO worker=0 step=1234 loss=0.4321 ok\n".repeat(160); // ~10 KB
    const parts: string[] = ["HEAD_MARKER_0001 initial boot line\n"];
    for (let i = 0; i < 510; i++) parts.push(lineChunk);
    parts.push("TAIL_MARKER_9999 final shutdown line\n");
    fs.writeFileSync(path.join(fixtureDir, "huge-train.log"), parts.join(""));

    // Structured data & code & media & PDF & 0-byte & >10MB image
    const noteContent = "# Editable Note\nline two\n";
    fs.writeFileSync(path.join(fixtureDir, "notes.md"), noteContent);
    expectedNoteSha256 = crypto.createHash("sha256").update(noteContent).digest("hex");

    fs.writeFileSync(path.join(fixtureDir, "config.json"), '{"lr":0.001,"layers":[4,8]}');
    fs.writeFileSync(path.join(fixtureDir, "events.jsonl"), '{"step":1,"acc":0.8}\n{"step":2,"acc":0.9}\n');
    fs.writeFileSync(path.join(fixtureDir, "table.csv"), "model,score\nbasalt,99.1\ngranite,95.4\n");
    fs.writeFileSync(
      path.join(fixtureDir, "wide.log"),
      Array.from(
        { length: 120 },
        (_, i) => `line=${String(i + 1).padStart(3, "0")} ${"WIDE_COLUMN_PAYLOAD_".repeat(12)}`,
      ).join("\n") + "\n",
    );
    fs.writeFileSync(
      path.join(fixtureDir, "wide.csv"),
      [
        Array.from({ length: 10 }, (_, c) => `column_${c + 1}`).join(","),
        ...Array.from({ length: 80 }, (_, r) =>
          Array.from({ length: 10 }, (_, c) => `row_${r}_cell_value_${c}_extra_wide`).join(","),
        ),
      ].join("\n") + "\n",
    );
    fs.writeFileSync(path.join(fixtureDir, "script.ts"), "export const answer = 42;\n");
    fs.writeFileSync(path.join(fixtureDir, "empty.txt"), "");
    fs.writeFileSync(path.join(fixtureDir, "pixel.png"), TINY_PNG);
    fs.writeFileSync(path.join(fixtureDir, "huge-image.png"), Buffer.concat([TINY_PNG, Buffer.alloc(10_600_000, 0)]));
    fs.writeFileSync(path.join(fixtureDir, "report.pdf"), MINIMAL_PDF);

    fs.writeFileSync(path.join(noHashDir, "plain.txt"), "no hash here\n");

    dufs = await startDufsServer({ serveDir: fixtureDir, allowAll: true });
    dufsNoHash = await startDufsServer({ serveDir: noHashDir, allowUpload: true, allowDelete: true });
    chrome = await launchChromeSession("preview-03");
  }, 30_000);

  afterAll(async () => {
    await chrome?.close();
    await dufs?.stop();
    await dufsNoHash?.stop();
    if (fixtureDir) fs.rmSync(fixtureDir, { recursive: true, force: true });
    if (noHashDir) fs.rmSync(noHashDir, { recursive: true, force: true });
  });

  test("renders sanitized idle README.md, verifies 206 Range 64 KB Head/Tail/More on 5 MB log, structured views, media guards, and ?hash", async () => {
    const responses: Array<{ url: string; status: number; contentLength: string | null }> = [];
    const offResp = chrome.cdp.on("Network.responseReceived", (params) => {
      const p = params as {
        response?: { url: string; status: number; headers?: Record<string, string> };
      };
      if (!p.response) return;
      const headers = p.response.headers ?? {};
      const cl = headers["content-length"] ?? headers["Content-Length"] ?? null;
      responses.push({ url: p.response.url, status: p.response.status, contentLength: cl });
    });

    try {
      await chrome.navigate(dufs.baseUrl);

      // Idle Inspector renders README.md sanitized by DOMPurify with mini-toolbar and unified surface background
      await chrome.waitForSelector('[data-testid="inspector-readme"] h1');
      const readmeText = await chrome.evalJs<string>(`document.querySelector('[data-testid="inspector-readme"]').innerText`);
      expect(readmeText).toContain("Project Notes");
      expect(await chrome.evalJs<unknown>("window.__xssImgFired")).toBeUndefined();
      expect(await chrome.evalJs<unknown>("window.__xssScriptFired")).toBeUndefined();

      const idleLayout = await chrome.evalJs<{
        hasToolbar: boolean;
        toolbarAbovePreview: boolean;
        sameBackground: boolean;
      }>(`(() => {
        const inspector = document.querySelector('[data-testid="inspector"]');
        const toolbar = document.querySelector('[data-testid="inspector-toolbar"]');
        const preview = document.querySelector('[data-testid="preview-stage"]');
        if (!inspector || !toolbar || !preview) return { hasToolbar: false, toolbarAbovePreview: false, sameBackground: false };
        return {
          hasToolbar: Boolean(toolbar.querySelector('[data-testid="inspector-quick-look-btn"]')),
          toolbarAbovePreview: toolbar.getBoundingClientRect().bottom <= preview.getBoundingClientRect().top + 1,
          sameBackground: getComputedStyle(preview).backgroundColor === getComputedStyle(inspector).backgroundColor,
        };
      })()`);
      expect(idleLayout).toEqual({
        hasToolbar: true,
        toolbarAbovePreview: true,
        sameBackground: true,
      });

      // Wide Markdown image scales down to fit the Inspector container instead of overflowing at 1440px
      await chrome.waitFor(() =>
        chrome.evalJs<boolean>(`(() => {
          const img = document.querySelector('[data-testid="inspector-readme"] img[alt="Wide banner"]');
          return Boolean(img && img.complete && img.naturalWidth === 1440);
        })()`),
      );
      const mdImgMetrics = await chrome.evalJs<{
        renderedWidth: number;
        renderedHeight: number;
        naturalWidth: number;
        mdClientWidth: number;
        mdScrollWidth: number;
      }>(`(() => {
        const md = document.querySelector('[data-testid="inspector-readme"]');
        const img = md.querySelector('img[alt="Wide banner"]');
        const r = img.getBoundingClientRect();
        return {
          renderedWidth: Math.round(r.width),
          renderedHeight: Math.round(r.height),
          naturalWidth: img.naturalWidth,
          mdClientWidth: md.clientWidth,
          mdScrollWidth: md.scrollWidth,
        };
      })()`);
      expect(mdImgMetrics.naturalWidth).toBe(1440);
      expect(mdImgMetrics.renderedWidth).toBeGreaterThan(0);
      expect(mdImgMetrics.renderedWidth).toBeLessThanOrEqual(mdImgMetrics.mdClientWidth);
      expect(mdImgMetrics.mdScrollWidth).toBeLessThanOrEqual(mdImgMetrics.mdClientWidth + 1);
      expect(Math.round((mdImgMetrics.renderedHeight / mdImgMetrics.renderedWidth) * 16)).toBe(10);

      // 5 MB log file -> 206 Partial Content (65536 bytes), Head -> Tail -> Load Earlier
      responses.length = 0;
      await chrome.clickSelector('[data-entry-name="huge-train.log"]');
      await chrome.waitFor(() =>
        chrome.evalJs<boolean>(
          `document.querySelector('[data-testid="preview-stage"]')?.innerText.includes("HEAD_MARKER_0001")`,
        ),
      );
      const headResp = responses.find((r) => r.url.endsWith("/huge-train.log") && r.status === 206);
      expect(headResp).toBeDefined();
      expect(headResp?.contentLength).toBe("65536");
      expect(
        await chrome.evalJs<boolean>(
          `document.querySelector('[data-testid="preview-stage"]')?.innerText.includes("TAIL_MARKER_9999")`,
        ),
      ).toBe(false);

      // Switch to Tail 64 KB -> another 206 (65536 bytes) containing TAIL_MARKER_9999
      responses.length = 0;
      await chrome.clickSelector('[data-testid="slice-tail-btn"]');
      await chrome.waitFor(() =>
        chrome.evalJs<boolean>(
          `document.querySelector('[data-testid="preview-stage"]')?.innerText.includes("TAIL_MARKER_9999")`,
        ),
      );
      const tailResp = responses.find((r) => r.url.endsWith("/huge-train.log") && r.status === 206);
      expect(tailResp).toBeDefined();
      expect(tailResp?.contentLength).toBe("65536");

      // Load Earlier 64 KB increases loaded slice range
      await chrome.clickSelector('[data-testid="slice-load-more-btn"]');
      await chrome.waitFor(() =>
        chrome.evalJs<boolean>(
          `document.querySelector('[data-testid="slice-banner"]')?.innerText.includes("131") || (document.querySelector('[data-testid="code-preview"]')?.innerText.length ?? 0) > 70000`,
        ),
      );

      // Structured JSON, JSONL, CSV + Formatted <-> Raw toggles
      await chrome.clickSelector('[data-entry-name="config.json"]');
      await chrome.waitFor(() =>
        chrome.evalJs<boolean>(`document.querySelector('[data-testid="code-preview"]')?.innerText.includes("\\n  \\"lr\\"")`),
      );
      await chrome.clickSelector('[data-testid="mode-raw-btn"]');
      await chrome.waitFor(() =>
        chrome.evalJs<boolean>(`document.querySelector('[data-testid="code-preview"]')?.innerText.includes('{"lr":0.001')`),
      );

      await chrome.clickSelector('[data-entry-name="events.jsonl"]');
      await chrome.waitForSelector('[data-testid="jsonl-preview"]');

      await chrome.clickSelector('[data-entry-name="table.csv"]');
      await chrome.waitForSelector('[data-testid="csv-preview"]');
      const csvText = await chrome.evalJs<string>(`document.querySelector('[data-testid="csv-preview"]').innerText`);
      expect(csvText).toContain("basalt");
      expect(csvText).toContain("99.1");

      // Wide multi-line code & wide multi-row CSV keep horizontal scrollbar pinned to visible preview viewport without scrolling to bottom
      await chrome.clickSelector('[data-entry-name="wide.log"]');
      await chrome.waitFor(() =>
        chrome.evalJs<boolean>(`document.querySelector('[data-testid="code-preview"]')?.innerText.includes("line=001")`),
      );
      const codeScrollMetrics = await readPreviewScrollMetrics(chrome, '[data-testid="code-preview"]');
      expect(codeScrollMetrics.scrollTop).toBe(0);
      expect(codeScrollMetrics.scrollH).toBeGreaterThan(codeScrollMetrics.clientH);
      expect(codeScrollMetrics.scrollW).toBeGreaterThan(codeScrollMetrics.clientW);
      expect(codeScrollMetrics.bottomVisible).toBe(true);
      expect(codeScrollMetrics.scrolledLeft).toBeGreaterThan(0);

      await chrome.clickSelector('[data-entry-name="wide.csv"]');
      await chrome.waitFor(() =>
        chrome.evalJs<boolean>(`document.querySelector('[data-testid="csv-preview"]')?.innerText.includes("column_10")`),
      );
      const csvScrollMetrics = await readPreviewScrollMetrics(chrome, '[data-testid="csv-preview"]');
      expect(csvScrollMetrics.scrollH).toBeGreaterThan(csvScrollMetrics.clientH);
      expect(csvScrollMetrics.scrollW).toBeGreaterThan(csvScrollMetrics.clientW);
      expect(csvScrollMetrics.bottomVisible).toBe(true);
      expect(csvScrollMetrics.scrolledLeft).toBeGreaterThan(0);

      // Lazy highlight.js code highlighting
      await chrome.clickSelector('[data-entry-name="script.ts"]');
      await chrome.waitFor(() =>
        chrome.evalJs<boolean>(`Boolean(document.querySelector('[data-testid="code-preview"] .hljs-keyword'))`),
      );

      // Small image eager load + Dimensions metadata, large image (>10 MB) guard
      await chrome.clickSelector('[data-entry-name="pixel.png"]');
      await chrome.waitFor(() =>
        chrome.evalJs<boolean>(`document.querySelector('[data-testid="inspector-meta"]')?.innerText.includes("1 × 1 px")`),
      );
      const inspectorImgAlign = await chrome.evalJs<{ topOffset: number; centeredHoriz: boolean }>(`(() => {
        const stage = document.querySelector('[data-testid="image-preview"]');
        const img = stage?.querySelector('img');
        if (!stage || !img) return { topOffset: 999, centeredHoriz: false };
        const sr = stage.getBoundingClientRect();
        const ir = img.getBoundingClientRect();
        const stageMid = sr.left + sr.width / 2;
        const imgMid = ir.left + ir.width / 2;
        return { topOffset: ir.top - sr.top, centeredHoriz: Math.abs(stageMid - imgMid) <= 2 };
      })()`);
      expect(inspectorImgAlign.topOffset).toBeLessThanOrEqual(20);
      expect(inspectorImgAlign.centeredHoriz).toBe(true);

      // Quick Look keeps media vertically centered
      await chrome.pressKey(" ");
      await chrome.waitForSelector('[data-testid="quick-look-modal"]');
      const qlImgCentered = await chrome.evalJs<boolean>(`(() => {
        const stage = document.querySelector('[data-testid="quick-look-modal"] [data-testid="image-preview"]');
        const img = stage?.querySelector('img');
        if (!stage || !img) return false;
        const sr = stage.getBoundingClientRect();
        const ir = img.getBoundingClientRect();
        return Math.abs((sr.top + sr.height / 2) - (ir.top + ir.height / 2)) <= 2;
      })()`);
      expect(qlImgCentered).toBe(true);
      await chrome.pressKey("Escape");
      await chrome.waitFor(() => chrome.evalJs<boolean>(`!document.querySelector('[data-testid="quick-look-modal"]')`));

      await chrome.clickSelector('[data-entry-name="huge-image.png"]');
      await chrome.waitForSelector('[data-testid="load-large-image-btn"]');

      // PDF embed without restrictive sandbox
      await chrome.clickSelector('[data-entry-name="report.pdf"]');
      await chrome.waitForSelector('[data-testid="pdf-preview"]');

      // 0-byte file handles RFC 9110 §14.2 cleanly
      await chrome.clickSelector('[data-entry-name="empty.txt"]');
      await chrome.waitForSelector('[data-testid="empty-file-preview"]');

      // Verify single-entry layout order (Stats -> Mini-Toolbar -> Preview) and responsive icon/label toggle on divider drag
      const narrowLayout = await chrome.evalJs<{
        metaAboveToolbar: boolean;
        toolbarAbovePreview: boolean;
        labelWidthNarrow: number;
      }>(`(() => {
        const meta = document.querySelector('[data-testid="inspector-meta"]');
        const toolbar = document.querySelector('[data-testid="inspector-toolbar"]');
        const preview = document.querySelector('[data-testid="preview-stage"]');
        const label = document.querySelector('[data-testid="inspector-quick-look-btn"] .wb-btn-label');
        return {
          metaAboveToolbar: Boolean(meta && toolbar && meta.getBoundingClientRect().bottom <= toolbar.getBoundingClientRect().top + 1),
          toolbarAbovePreview: Boolean(toolbar && preview && toolbar.getBoundingClientRect().bottom <= preview.getBoundingClientRect().top + 1),
          labelWidthNarrow: label ? label.getBoundingClientRect().width : -1,
        };
      })()`);
      expect(narrowLayout.metaAboveToolbar).toBe(true);
      expect(narrowLayout.toolbarAbovePreview).toBe(true);
      expect(narrowLayout.labelWidthNarrow).toBe(0);

      const handleRect = await chrome.evalJs<{ x: number; y: number } | null>(`(() => {
        const h = document.querySelector('[title="Resize Inspector"]');
        if (!h) return null;
        const r = h.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      expect(handleRect).not.toBeNull();
      await chrome.dragPoints(handleRect!.x, handleRect!.y, handleRect!.x - 60, handleRect!.y);
      await chrome.waitFor(() =>
        chrome.evalJs<boolean>(
          `document.querySelector('[data-testid="inspector"]')?.getBoundingClientRect().width === 380 && (document.querySelector('[data-testid="inspector-quick-look-btn"] .wb-btn-label')?.getBoundingClientRect().width ?? 0) > 0`,
        ),
      );

      // Compute SHA-256 via ?hash
      await chrome.clickSelector('[data-entry-name="notes.md"]');
      await chrome.waitForSelector('[data-testid="compute-hash-btn"]');
      await chrome.clickSelector('[data-testid="compute-hash-btn"]');
      await chrome.waitForSelector('[data-testid="hash-digest"]');
      const digest = await chrome.evalJs<string>(`document.querySelector('[data-testid="hash-digest"]').innerText.trim()`);
      expect(digest).toBe(expectedNoteSha256);

      // Verify hash-disabled server surfaces friendly error rather than crashing
      await chrome.navigate(dufsNoHash.baseUrl);
      await chrome.clickSelector('[data-entry-name="plain.txt"]');
      await chrome.waitForSelector('[data-testid="compute-hash-btn"]');
      await chrome.clickSelector('[data-testid="compute-hash-btn"]');
      await chrome.waitForSelector('[data-testid="hash-error"]');
      const hashErr = await chrome.evalJs<string>(`document.querySelector('[data-testid="hash-error"]').innerText`);
      expect(hashErr.toLowerCase()).toContain("disabled");

      expect(chrome.exceptions).toEqual([]);
    } finally {
      offResp();
    }
  }, 35_000);

  test("supports Spacebar Quick Look stepping (single + multi-select subset), EditorSurface Tab/Ctrl+S/dirty guard, and ?edit/?view deep links", async () => {
    await chrome.navigate(dufs.baseUrl);
    await chrome.waitForSelector('[data-entry-name="config.json"]');

    // Select 3 files (config.json, events.jsonl, notes.md) and open Quick Look subset
    await chrome.clickSelector('[data-entry-name="config.json"]');
    await chrome.clickSelector('[data-entry-name="events.jsonl"]', { modifiers: 2 }); // Ctrl
    await chrome.clickSelector('[data-entry-name="notes.md"]', { modifiers: 2 });

    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(`document.querySelectorAll('[data-entry-name][data-selected="true"]').length === 3`),
    );

    // Multi-select Inspector follows Stats -> Mini-Toolbar -> Selected List order
    const multiOrder = await chrome.evalJs<boolean>(`(() => {
      const meta = document.querySelector('[data-testid="inspector"] .wb-meta-grid');
      const toolbar = document.querySelector('[data-testid="inspector-toolbar"]');
      const list = document.querySelector('[data-testid="inspector-multi-list"]');
      return Boolean(
        meta && toolbar && list &&
        meta.getBoundingClientRect().bottom <= toolbar.getBoundingClientRect().top + 1 &&
        toolbar.getBoundingClientRect().bottom <= list.getBoundingClientRect().top + 1
      );
    })()`);
    expect(multiOrder).toBe(true);

    await chrome.pressKey(" ");
    await chrome.waitForSelector('[data-testid="quick-look-modal"]');

    // Quick Look modal omits stats table completely
    expect(
      await chrome.evalJs<boolean>(
        `Boolean(document.querySelector('[data-testid="quick-look-modal"] [data-testid="inspector-meta"]'))`,
      ),
    ).toBe(false);

    // Quick Look maximize toggle sits immediately next to Close (X) and toggles full viewport size
    const qlGeometryBefore = await chrome.evalJs<{
      w: number;
      h: number;
      vw: number;
      vh: number;
      nextToClose: boolean;
    }>(`(() => {
      const m = document.querySelector('[data-testid="quick-look-modal"]');
      const maxBtn = document.querySelector('[data-testid="quick-look-maximize-btn"]');
      const closeBtn = document.querySelector('[data-testid="quick-look-close-btn"]');
      const r = m.getBoundingClientRect();
      return {
        w: Math.round(r.width),
        h: Math.round(r.height),
        vw: window.innerWidth,
        vh: window.innerHeight,
        nextToClose: Boolean(maxBtn && closeBtn && maxBtn.nextElementSibling === closeBtn),
      };
    })()`);
    expect(qlGeometryBefore.nextToClose).toBe(true);
    expect(qlGeometryBefore.w).toBeLessThan(qlGeometryBefore.vw);

    await chrome.clickSelector('[data-testid="quick-look-maximize-btn"]');
    const qlGeometryMax = await chrome.evalJs<{ w: number; h: number; vw: number; vh: number }>(`(() => {
      const r = document.querySelector('[data-testid="quick-look-modal"]').getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), vw: window.innerWidth, vh: window.innerHeight };
    })()`);
    expect(qlGeometryMax.w).toBe(qlGeometryMax.vw);
    expect(qlGeometryMax.h).toBe(qlGeometryMax.vh);

    await chrome.clickSelector('[data-testid="quick-look-maximize-btn"]');
    const qlGeometryRestored = await chrome.evalJs<{ w: number; h: number }>(`(() => {
      const r = document.querySelector('[data-testid="quick-look-modal"]').getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    })()`);
    expect(qlGeometryRestored.w).toBe(qlGeometryBefore.w);
    expect(qlGeometryRestored.h).toBe(qlGeometryBefore.h);

    const pos1 = await chrome.evalJs<string>(`document.querySelector('[data-testid="quick-look-position"]').innerText`);
    expect(pos1).toBe("3 of 3 selected");

    // Step across the 3 selected items and confirm background selection count stays 3
    await chrome.pressKey("ArrowDown");
    await chrome.waitFor(async () => {
      const p = await chrome.evalJs<string>(`document.querySelector('[data-testid="quick-look-position"]')?.innerText ?? ""`);
      return p !== pos1;
    });
    const pos2 = await chrome.evalJs<string>(`document.querySelector('[data-testid="quick-look-position"]').innerText`);
    expect(pos2).toBe("1 of 3 selected");
    expect(
      await chrome.evalJs<number>(`document.querySelectorAll('[data-entry-name][data-selected="true"]').length`),
    ).toBe(3);

    // Close Quick Look with Spacebar
    await chrome.pressKey(" ");
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(`!document.querySelector('[data-testid="quick-look-modal"]')`),
    );

    // Single-select notes.md, open Quick Look, press E -> EditorSurface
    await chrome.clickSelector('[data-entry-name="notes.md"]');
    await chrome.pressKey(" ");
    await chrome.waitForSelector('[data-testid="quick-look-modal"]');
    await chrome.pressKey("e");
    await chrome.waitForSelector('[data-testid="editor-surface"]');

    // Focus textarea, type Tab + text, verify dirty guard on Esc, keep editing, save with Ctrl+S
    await chrome.clickSelector('[data-testid="editor-textarea"]');
    await chrome.pressKey("Tab");
    await chrome.typeText("EDITED_BY_E2E");
    await chrome.waitForSelector('[data-testid="editor-dirty-badge"]');

    // Esc triggers unsaved confirm -> Keep Editing
    await chrome.pressKey("Escape");
    await chrome.waitForSelector('[data-testid="unsaved-confirm"]');
    await chrome.clickSelector('[data-testid="keep-editing-btn"]');
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(`!document.querySelector('[data-testid="unsaved-confirm"]')`),
    );

    // Ctrl+S saves via PUT -> dirty badge disappears -> disk updated
    await chrome.pressKey("s", { modifiers: 2 });
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(`!document.querySelector('[data-testid="editor-dirty-badge"]')`),
    );
    const savedOnDisk = fs.readFileSync(path.join(fixtureDir, "notes.md"), "utf8");
    expect(savedOnDisk).toContain("  EDITED_BY_E2E");

    // Direct ?edit URL boot opens EditorSurface on notes.md
    await chrome.navigate(`${dufs.baseUrl}notes.md?edit`);
    await chrome.waitForSelector('[data-testid="editor-surface"]');
    const editTitle = await chrome.evalJs<string>(`document.querySelector('.wb-ql-header').innerText`);
    expect(editTitle).toContain("notes.md");

    // Direct ?view URL boot opens Quick Look (read-only) on config.json
    await chrome.navigate(`${dufs.baseUrl}config.json?view`);
    await chrome.waitForSelector('[data-testid="quick-look-modal"]');
    const isEditor = await chrome.evalJs<boolean>(`Boolean(document.querySelector('[data-testid="editor-surface"]'))`);
    expect(isEditor).toBe(false);
    const viewTitle = await chrome.evalJs<string>(`document.querySelector('.wb-ql-header').innerText`);
    expect(viewTitle).toContain("config.json");

    expect(chrome.exceptions).toEqual([]);
  }, 35_000);
});
