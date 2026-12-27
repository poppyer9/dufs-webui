import { afterAll, beforeAll, describe, expect, test } from "bun:test";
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

const PKG_VERSION = (
  JSON.parse(fs.readFileSync(path.join(import.meta.dir, "..", "..", "package.json"), "utf8")) as { version: string }
).version;
const EXPECTED_VERSION_RE = new RegExp(
  `^${PKG_VERSION.replaceAll(".", "\\.")}(?:-\\d{8}\\.(?:[0-9a-f]{7,}|nogit))?$`,
);

// Minimal 1x1 PNG bytes
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function assertFaviconsLoaded(chrome: ChromeSession, expectedPrefix?: string): Promise<void> {
  const iconUrls = await chrome.evalJs<string[]>(
    `Array.from(document.querySelectorAll('link[rel="icon"]')).map((l) => l.href)`,
  );
  expect(iconUrls.length).toBe(2);
  for (const iconUrl of iconUrls) {
    if (expectedPrefix) expect(iconUrl).toContain(expectedPrefix);
    const res = await fetch(iconUrl);
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(100);
  }
}

describe("Ticket 02 E2E: live dufs + headless Chrome CDP navigation & selection", () => {
  let rootFixtureDir: string;
  let prefixFixtureDir: string;
  let dufsRoot: DufsInstance;
  let dufsPrefix: DufsInstance;
  let chrome: ChromeSession;

  beforeAll(async () => {
    if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
      throw new Error("dist/index.html missing — run `bun run build` before E2E tests");
    }

    fs.mkdirSync(SCRATCH_E2E_DIR, { recursive: true });
    rootFixtureDir = fs.mkdtempSync(path.join(SCRATCH_E2E_DIR, "fixture-root-"));
    prefixFixtureDir = fs.mkdtempSync(path.join(SCRATCH_E2E_DIR, "fixture-prefix-"));

    // Populate root fixture tree
    fs.mkdirSync(path.join(rootFixtureDir, "runs/2026-12-09/checkpoints"), { recursive: true });
    fs.mkdirSync(path.join(rootFixtureDir, "datasets"), { recursive: true });
    fs.mkdirSync(path.join(rootFixtureDir, "many10k"), { recursive: true });
    fs.writeFileSync(path.join(rootFixtureDir, "alpha.txt"), "hello world\n");
    fs.writeFileSync(path.join(rootFixtureDir, "beta.log"), "x".repeat(4096));
    fs.writeFileSync(path.join(rootFixtureDir, "small.png"), TINY_PNG);
    fs.writeFileSync(path.join(rootFixtureDir, "large.png"), Buffer.alloc(2_200_000, 0));
    fs.writeFileSync(path.join(rootFixtureDir, "runs/summary.md"), "# Runs\n");
    fs.writeFileSync(path.join(rootFixtureDir, "runs/2026-12-09/metrics.json"), '{"loss":0.1}\n');
    fs.writeFileSync(path.join(rootFixtureDir, "datasets/shards.csv"), "a,b\n1,2\n");

    // 10,000 files for virtualized table stress check
    for (let i = 0; i < 10_000; i++) {
      fs.writeFileSync(path.join(rootFixtureDir, "many10k", `f_${String(i).padStart(5, "0")}.txt`), "");
    }

    // Prefix fixture tree
    fs.mkdirSync(path.join(prefixFixtureDir, "docs"), { recursive: true });
    fs.writeFileSync(path.join(prefixFixtureDir, "docs/guide.md"), "# Prefix Guide\n");

    dufsRoot = await startDufsServer({
      serveDir: rootFixtureDir,
      allowAll: true,
    });
    dufsPrefix = await startDufsServer({
      serveDir: prefixFixtureDir,
      allowAll: true,
      pathPrefix: "sub",
    });
    chrome = await launchChromeSession("nav");
  }, 30_000);

  afterAll(async () => {
    await chrome?.close();
    await dufsRoot?.stop();
    await dufsPrefix?.stop();
    if (rootFixtureDir) fs.rmSync(rootFixtureDir, { recursive: true, force: true });
    if (prefixFixtureDir) fs.rmSync(prefixFixtureDir, { recursive: true, force: true });
  });

  test("hydrates __INDEX_DATA__ with zero ?json fetch, normalizes dufs 0.47.0 permissions, navigates SPA + Back/Forward + Backspace, lazy Sidebar tree + Pins, Location Bar Alt+L, dir_exists:false", async () => {
    chrome.clearRequests();
    await chrome.navigate(dufsRoot.baseUrl);

    // Zero ?json fetch on initial page load
    const initialJsonFetches = chrome.requests.filter((r) => r.url.includes("?json"));
    expect(initialJsonFetches.length).toBe(0);

    // Confirm dufs 0.47.0 -A normalized to read-write in Inspector
    const inspectorText = await chrome.evalJs<string>(`document.querySelector('[data-testid="inspector"]').innerText`);
    expect(inspectorText).toContain("read-write");

    // Initial root load: Tier 1 Back/Forward disabled, context menu nav row has Back/Forward disabled & Refresh enabled (no duplicate text row)
    expect(await chrome.evalJs<boolean>(`document.querySelector('[data-testid="nav-back-btn"]').disabled`)).toBe(true);
    expect(await chrome.evalJs<boolean>(`document.querySelector('[data-testid="nav-forward-btn"]').disabled`)).toBe(true);
    await chrome.clickSelector('[data-testid="directory-scroll"]', { button: "right" });
    await chrome.waitForSelector('[data-testid="context-menu"]');
    const initialCtxNav = await chrome.evalJs<{ backDisabled: boolean; forwardDisabled: boolean; refreshCount: number }>(`({
      backDisabled: document.querySelector('[data-ctx-action="back"]').disabled,
      forwardDisabled: document.querySelector('[data-ctx-action="forward"]').disabled,
      refreshCount: document.querySelectorAll('[data-ctx-action="refresh"]').length,
    })`);
    expect(initialCtxNav).toEqual({ backDisabled: true, forwardDisabled: true, refreshCount: 1 });
    await chrome.pressKey("Escape");

    // Place a window sentinel to prove subsequent navigation NEVER reloads the page
    await chrome.evalJs(`window.__spaSentinel = "alive";`);

    // Lazy Sidebar tree expand of /runs without changing Directory Pane away from "/"
    const rootLabels = await chrome.evalJs<{ pin: string; tree: string; crumb: string }>(`({
      pin: document.querySelector('[data-pin-dir="/"]')?.textContent?.trim() ?? '',
      tree: document.querySelector('[data-tree-dir="/"]')?.textContent?.trim() ?? '',
      crumb: document.querySelector('[data-breadcrumb-dir="/"]')?.textContent?.trim() ?? '',
    })`);
    expect(rootLabels).toEqual({ pin: "Files", tree: "Files", crumb: "Files" });

    await chrome.clickSelector('[data-tree-toggle="/runs"]');
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(
        `Boolean(document.querySelector('[data-tree-dir="/runs/2026-12-09"]')) && document.querySelector('[data-testid="location-bar"]').innerText.includes('Files')`,
      ),
    );
    expect(chrome.requests.some((r) => r.url.endsWith("/runs/?json"))).toBe(true);

    // Double-click "datasets" folder to navigate via ?json without reload, then right-click Refresh -> Sidebar tree stays expanded!
    await chrome.dblClickSelector('[data-entry-name="datasets"]');
    await chrome.waitForSelector('[data-entry-name="shards.csv"]');
    expect(await chrome.evalJs<boolean>(`document.querySelector('[data-testid="nav-back-btn"]').disabled`)).toBe(false);
    expect(await chrome.evalJs<boolean>(`document.querySelector('[data-testid="nav-forward-btn"]').disabled`)).toBe(true);
    await chrome.clickSelector('[data-testid="directory-scroll"]', { button: "right" });
    await chrome.waitForSelector('[data-ctx-action="refresh"]');
    await chrome.clickSelector('[data-ctx-action="refresh"]');
    await chrome.waitForSelector('[data-entry-name="shards.csv"]');
    const treeStillExpanded = await chrome.evalJs<boolean>(
      `Boolean(document.querySelector('[data-tree-dir="/runs"]')) && Boolean(document.querySelector('[data-tree-dir="/runs/2026-12-09"]'))`,
    );
    expect(treeStillExpanded).toBe(true);

    // Context menu Back -> returns to "/", Forward enabled; Context menu Forward -> returns to "/datasets/"
    await chrome.clickSelector('[data-testid="directory-scroll"]', { button: "right" });
    await chrome.waitForSelector('[data-ctx-action="back"]:not(:disabled)');
    await chrome.clickSelector('[data-ctx-action="back"]');
    await chrome.waitForSelector('[data-entry-name="alpha.txt"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/");
    expect(await chrome.evalJs<boolean>(`document.querySelector('[data-testid="nav-back-btn"]').disabled`)).toBe(true);
    expect(await chrome.evalJs<boolean>(`document.querySelector('[data-testid="nav-forward-btn"]').disabled`)).toBe(false);

    await chrome.clickSelector('[data-testid="directory-scroll"]', { button: "right" });
    await chrome.waitForSelector('[data-ctx-action="forward"]:not(:disabled)');
    await chrome.clickSelector('[data-ctx-action="forward"]');
    await chrome.waitForSelector('[data-entry-name="shards.csv"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/datasets/");

    // Tier 1 Back / Forward buttons
    await chrome.clickSelector('[data-testid="nav-back-btn"]');
    await chrome.waitForSelector('[data-entry-name="alpha.txt"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/");
    expect(await chrome.evalJs<boolean>(`document.querySelector('[data-testid="nav-back-btn"]').disabled`)).toBe(true);
    expect(await chrome.evalJs<boolean>(`document.querySelector('[data-testid="nav-forward-btn"]').disabled`)).toBe(false);
    await chrome.clickSelector('[data-testid="nav-forward-btn"]');
    await chrome.waitForSelector('[data-entry-name="shards.csv"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/datasets/");
    expect(await chrome.evalJs<boolean>(`document.querySelector('[data-testid="nav-back-btn"]').disabled`)).toBe(false);
    expect(await chrome.evalJs<boolean>(`document.querySelector('[data-testid="nav-forward-btn"]').disabled`)).toBe(true);

    // Alt+Left / Alt+Right / R shortcuts
    await chrome.pressKey("ArrowLeft", { modifiers: 1 });
    await chrome.waitForSelector('[data-entry-name="alpha.txt"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/");
    await chrome.pressKey("ArrowRight", { modifiers: 1 });
    await chrome.waitForSelector('[data-entry-name="shards.csv"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/datasets/");
    chrome.clearRequests();
    await chrome.pressKey("r");
    await chrome.waitFor(() => Promise.resolve(chrome.requests.some((req) => req.url.endsWith("/datasets/?json"))));

    // Full page reload (Ctrl-R equivalent) while inside /datasets/ keeps Sidebar tree expanded
    await chrome.cdp.send("Page.reload");
    await chrome.waitForSelector('[data-entry-name="shards.csv"]');
    expect(await chrome.evalJs<unknown>("window.__spaSentinel")).toBeUndefined();
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/datasets/");
    await chrome.waitForSelector('[data-tree-dir="/runs/2026-12-09"]');
    const treeExpandedAfterReload = await chrome.evalJs<boolean>(
      `Boolean(document.querySelector('[data-tree-dir="/runs"]')) && Boolean(document.querySelector('[data-tree-dir="/runs/2026-12-09"]'))`,
    );
    expect(treeExpandedAfterReload).toBe(true);
    await chrome.evalJs(`window.__spaSentinel = "alive";`);

    // Go back to "/" before continuing
    await chrome.pressKey("Backspace");
    await chrome.waitForSelector('[data-entry-name="alpha.txt"]');

    // Double-click "runs" folder to navigate via ?json without reload
    await chrome.dblClickSelector('[data-entry-name="runs"]');
    await chrome.waitForSelector('[data-entry-name="summary.md"]');
    expect(await chrome.evalJs<string>("window.__spaSentinel")).toBe("alive");
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/runs/");

    // Pin /runs and verify it appears in Sidebar Pinned Directories
    await chrome.clickSelector('[data-testid="pin-dir-btn"]');
    await chrome.waitForSelector('[data-pin-dir="/runs"]');

    // Backspace goes up to "/"
    await chrome.pressKey("Backspace");
    await chrome.waitForSelector('[data-entry-name="alpha.txt"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/");

    // Browser Back & Forward via history
    await chrome.evalJs("history.back()");
    await chrome.waitForSelector('[data-entry-name="summary.md"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/runs/");

    await chrome.evalJs("history.forward()");
    await chrome.waitForSelector('[data-entry-name="alpha.txt"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/");

    // Alt+L jumps to a non-existent folder -> dir_exists: false banner
    await chrome.pressKey("l", { modifiers: 1 }); // Alt = 1 in CDP
    await chrome.waitForSelector('[data-testid="location-input"]');
    await chrome.typeText("/new-upload-dir");
    await chrome.pressKey("Enter");
    await chrome.waitForSelector('[data-testid="dir-not-exists-banner"]');
    expect(await chrome.evalJs<string>("window.__spaSentinel")).toBe("alive");

    // Alt+Up returns to "/"
    await chrome.pressKey("ArrowUp", { modifiers: 1 });
    await chrome.waitForSelector('[data-entry-name="alpha.txt"]');

    // Collapse /runs and toggle Sidebar closed, jump deep via Alt+L, then Reveal in Tree from Location Bar context menu
    await chrome.clickSelector('[data-tree-toggle="/runs"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`!document.querySelector('[data-tree-dir="/runs/2026-12-09"]')`));
    await chrome.pressKey("b", { modifiers: 2 }); // Ctrl+B toggles Sidebar closed
    await chrome.waitFor(() => chrome.evalJs<boolean>(`!document.querySelector('[data-testid="sidebar"]')`));

    await chrome.pressKey("l", { modifiers: 1 });
    await chrome.waitForSelector('[data-testid="location-input"]');
    await chrome.typeText("/runs/2026-12-09/checkpoints");
    await chrome.pressKey("Enter");
    await chrome.waitForSelector('[data-breadcrumb-dir="/runs/2026-12-09/checkpoints"]');

    // Root has no sibling dropdown button; deeper segments do
    expect(await chrome.evalJs<boolean>(`Boolean(document.querySelector('[data-breadcrumb-siblings="/"]'))`)).toBe(false);

    // Right-click active breadcrumb -> Reveal in Tree opens Sidebar and expands ancestors
    await chrome.clickSelector('[data-breadcrumb-dir="/runs/2026-12-09/checkpoints"]', { button: "right" });
    await chrome.waitForSelector('[data-ctx-action="reveal-in-tree"]');
    await chrome.clickSelector('[data-ctx-action="reveal-in-tree"]');
    await chrome.waitForSelector('[data-tree-dir="/runs/2026-12-09/checkpoints"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/runs/2026-12-09/checkpoints/");

    // Click sibling dropdown on /runs breadcrumb and navigate to sibling /datasets
    await chrome.clickSelector('[data-breadcrumb-siblings="/runs"]');
    await chrome.waitForSelector('[data-testid="breadcrumb-sibling-menu"] [data-sibling-dir="/datasets"]');
    expect(
      await chrome.evalJs<string | null>(
        `document.querySelector('[data-testid="breadcrumb-sibling-menu"] [data-sibling-dir="/runs"]')?.getAttribute('data-current') ?? null`,
      ),
    ).toBe("true");
    await chrome.clickSelector('[data-testid="breadcrumb-sibling-menu"] [data-sibling-dir="/datasets"]');
    await chrome.waitForSelector('[data-entry-name="shards.csv"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/datasets/");
  }, 30_000);

  test("Filter (/), Details sorting, Icons <= 2MB lazy thumbnails, Theme toggle, Selection physics (Ctrl/Shift/Ctrl+A/Marquee/middle-click), and 10k-row virtualization", async () => {
    await chrome.navigate(dufsRoot.baseUrl);
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(
        `window.__spaSentinel === undefined && Boolean(document.querySelector('[data-entry-name="alpha.txt"]'))`,
      ),
    );

    // "/" opens instant local Filter
    await chrome.pressKey("/");
    await chrome.typeText("beta");
    await chrome.waitFor(async () => {
      const count = await chrome.evalJs<number>(`document.querySelectorAll('[data-entry-name]').length`);
      return count === 1;
    });
    await chrome.pressKey("Escape");
    await chrome.waitFor(() => chrome.evalJs<boolean>(`document.querySelectorAll('[data-entry-name]').length > 3`));

    // Sort by Size descending -> large.png comes before alpha.txt (folders remain on top)
    await chrome.clickSelector('[data-sort-col="size"]');
    await chrome.clickSelector('[data-sort-col="size"]');
    const firstFileName = await chrome.evalJs<string>(
      `[...document.querySelectorAll('[data-entry-dir="false"]')][0]?.getAttribute('data-entry-name')`,
    );
    expect(firstFileName).toBe("large.png");

    // Switch to Icons view (Alt+2): small.png (<= 2MB) renders <img>, large.png (> 2MB) renders icon only
    await chrome.pressKey("2", { modifiers: 1 });
    await chrome.waitFor(async () => {
      const smallHasImg = await chrome.evalJs<boolean>(
        `Boolean(document.querySelector('[data-entry-name="small.png"] img'))`,
      );
      const largeHasImg = await chrome.evalJs<boolean>(
        `Boolean(document.querySelector('[data-entry-name="large.png"] img'))`,
      );
      return smallHasImg && !largeHasImg;
    });

    // Switch back to Details view (Alt+1)
    await chrome.pressKey("1", { modifiers: 1 });
    await chrome.waitForSelector(".wb-details-header");

    // Draggable Details header dividers adjust column widths and align header + rows
    await chrome.waitForSelector('[data-testid="col-resize-name"]');
    const colBox1 = await chrome.getBox('[data-testid="col-resize-name"]');
    await chrome.dragPoints(colBox1.x + colBox1.width / 2, colBox1.y + colBox1.height / 2, colBox1.x - 50, colBox1.y + colBox1.height / 2);
    const colsAfterNameDrag = await chrome.evalJs<{ headerCols: string; rowCols: string; kindW: number }>(`(() => {
      const h = document.querySelector('.wb-details-header');
      const r = document.querySelector('[data-entry-name="alpha.txt"]');
      const hCols = h ? getComputedStyle(h).gridTemplateColumns.split(' ') : [];
      return {
        headerCols: h ? getComputedStyle(h).gridTemplateColumns : '',
        rowCols: r ? getComputedStyle(r).gridTemplateColumns : '',
        kindW: parseFloat(hCols[1] || '0'),
      };
    })()`);
    expect(colsAfterNameDrag.kindW).toBeGreaterThan(130);
    expect(colsAfterNameDrag.rowCols).toBe(colsAfterNameDrag.headerCols);

    // Drag Name|Kind right past default Kind=96 -> widens Name immediately with zero dead zone
    const colBox1Right = await chrome.getBox('[data-testid="col-resize-name"]');
    const nameBeforeRightDrag = await chrome.evalJs<number>(
      `parseFloat(getComputedStyle(document.querySelector('.wb-details-header')).gridTemplateColumns.split(' ')[0] || '0')`,
    );
    await chrome.dragPoints(
      colBox1Right.x + colBox1Right.width / 2,
      colBox1Right.y + colBox1Right.height / 2,
      colBox1Right.x + 60,
      colBox1Right.y + colBox1Right.height / 2,
    );
    const nameAfterRightDrag = await chrome.evalJs<number>(
      `parseFloat(getComputedStyle(document.querySelector('.wb-details-header')).gridTemplateColumns.split(' ')[0] || '0')`,
    );
    expect(nameAfterRightDrag).toBeGreaterThan(nameBeforeRightDrag + 45);

    const colBox2 = await chrome.getBox('[data-testid="col-resize-kind"]');
    await chrome.dragPoints(colBox2.x + colBox2.width / 2, colBox2.y + colBox2.height / 2, colBox2.x + 25, colBox2.y + colBox2.height / 2);
    const sizeAfterKindDrag = await chrome.evalJs<number>(`(() => {
      const h = document.querySelector('.wb-details-header');
      const hCols = h ? getComputedStyle(h).gridTemplateColumns.split(' ') : [];
      return parseFloat(hCols[2] || '0');
    })()`);
    expect(sizeAfterKindDrag).toBeLessThan(100);

    // Double-click resets column widths to defaults (Kind=96, Size=108, Modified=146)
    await chrome.dblClickSelector('[data-testid="col-resize-name"]');
    const colsAfterReset = await chrome.evalJs<number[]>(`(() => {
      const h = document.querySelector('.wb-details-header');
      return h ? getComputedStyle(h).gridTemplateColumns.split(' ').slice(1).map((v) => Math.round(parseFloat(v))) : [];
    })()`);
    expect(colsAfterReset).toEqual([96, 108, 146]);

    // Theme toggle switches dark <-> light
    const initialTheme = await chrome.evalJs<string>(`document.documentElement.dataset.theme`);
    await chrome.clickSelector('[data-testid="theme-toggle-btn"]');
    const toggledTheme = await chrome.evalJs<string>(`document.documentElement.dataset.theme`);
    expect(toggledTheme).not.toBe(initialTheme);

    // Single-click + Shift+Click + Ctrl+A selection
    await chrome.clickSelector('[data-entry-name="alpha.txt"]');
    await chrome.clickSelector('[data-entry-name="small.png"]', { modifiers: 8 }); // Shift = 8 in CDP
    const shiftSelected = await chrome.evalJs<number>(
      `document.querySelectorAll('[data-entry-name][data-selected="true"]').length`,
    );
    expect(shiftSelected).toBeGreaterThanOrEqual(2);

    await chrome.pressKey("a", { modifiers: 2 }); // Ctrl = 2 in CDP
    const allCount = await chrome.evalJs<number>(`document.querySelectorAll('[data-entry-name]').length`);
    const allSelected = await chrome.evalJs<number>(
      `document.querySelectorAll('[data-entry-name][data-selected="true"]').length`,
    );
    expect(allSelected).toBe(allCount);

    // Empty-space Marquee drag box selects intersecting rows
    const scrollBox = await chrome.getBox('[data-testid="directory-scroll"]');
    const firstRowBox = await chrome.getBox('[data-entry-name="datasets"]');
    await chrome.dragPoints(
      scrollBox.x + scrollBox.width - 30,
      scrollBox.y + scrollBox.height - 30,
      scrollBox.x + scrollBox.width - 80,
      firstRowBox.y + 8,
    );
    const marqueeSelected = await chrome.evalJs<number>(
      `document.querySelectorAll('[data-entry-name][data-selected="true"]').length`,
    );
    expect(marqueeSelected).toBeGreaterThanOrEqual(2);

    // Middle-click on <a href> opens native browser tab
    const targetsBefore = await chrome.listTargets();
    await chrome.clickSelector('[data-entry-name="alpha.txt"] a.wb-entry-link', { button: "middle" });
    await chrome.waitFor(async () => {
      const targetsAfter = await chrome.listTargets();
      return targetsAfter.length > targetsBefore.length;
    });

    // Navigate into 10,000-entry directory and verify virtualized DOM row count stays bounded
    await chrome.dblClickSelector('[data-entry-name="many10k"]');
    await chrome.waitFor(async () => {
      const text = await chrome.evalJs<string>(`document.querySelector('[data-testid="status-strip"]').innerText`);
      return text.includes("10000 items");
    });
    const renderedRows = await chrome.evalJs<number>(`document.querySelectorAll('.wb-entry-row').length`);
    expect(renderedRows).toBeGreaterThan(10);
    expect(renderedRows).toBeLessThan(80);

    // Verify build version (<pkgVersion> or <pkgVersion>-<YYYYMMDD>.<sha>) and live favicon assets under root dufs
    const rootMetaVer = await chrome.evalJs<string>(
      `document.querySelector('meta[name="app-version"]')?.getAttribute('content') ?? ''`,
    );
    expect(rootMetaVer).toMatch(EXPECTED_VERSION_RE);
    const rootUiVer = await chrome.evalJs<string>(
      `document.querySelector('[data-testid="app-version"]')?.textContent?.trim() ?? ''`,
    );
    expect(rootUiVer).toBe(`v${rootMetaVer}`);
    await assertFaviconsLoaded(chrome);

    expect(chrome.exceptions).toEqual([]);
  }, 30_000);

  test("honors --path-prefix /sub for assets, JSON fetches, history URLs, and navigation", async () => {
    chrome.clearRequests();
    await chrome.navigate(dufsPrefix.baseUrl);
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/sub/");
    await chrome.waitForSelector('[data-entry-name="docs"]');

    const prefixLabels = await chrome.evalJs<{ pin: string; tree: string; crumb: string }>(`({
      pin: document.querySelector('[data-pin-dir="/"]')?.textContent?.trim() ?? '',
      tree: document.querySelector('[data-tree-dir="/"]')?.textContent?.trim() ?? '',
      crumb: document.querySelector('[data-breadcrumb-dir="/"]')?.textContent?.trim() ?? '',
    })`);
    expect(prefixLabels).toEqual({ pin: "sub", tree: "sub", crumb: "sub" });

    await assertFaviconsLoaded(chrome, "/sub/");

    await chrome.dblClickSelector('[data-entry-name="docs"]');
    await chrome.waitForSelector('[data-entry-name="guide.md"]');
    expect(await chrome.evalJs<string>("location.pathname")).toBe("/sub/docs/");
    expect(chrome.requests.some((r) => r.url.includes("/sub/docs/?json"))).toBe(true);
    expect(chrome.exceptions).toEqual([]);
  }, 20_000);
});
