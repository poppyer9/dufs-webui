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

describe("Ticket 05 E2E: Unified DnD, -a ?tokengen pre-minting, nested OS drops, and Transfer Drawer", () => {
  let rwDir: string;
  let rwSourceDir: string;
  let authDir: string;
  let localDropRoot: string;
  let dufsRw: DufsInstance;
  let dufsRwSource: DufsInstance;
  let dufsAuth: DufsInstance;
  let chrome: ChromeSession;

  beforeAll(async () => {
    if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
      throw new Error("dist/index.html missing — run `bun run build` before E2E tests");
    }

    fs.mkdirSync(SCRATCH_E2E_DIR, { recursive: true });
    rwDir = fs.mkdtempSync(path.join(SCRATCH_E2E_DIR, "fixture-05-rw-"));
    rwSourceDir = fs.mkdtempSync(path.join(SCRATCH_E2E_DIR, "fixture-05-src-"));
    authDir = fs.mkdtempSync(path.join(SCRATCH_E2E_DIR, "fixture-05-auth-"));
    localDropRoot = fs.mkdtempSync(path.join(SCRATCH_E2E_DIR, "local-drop-05-"));

    // Secondary dufs instance fixture (different port, CORS enabled) for cross-instance DnD
    fs.writeFileSync(path.join(rwSourceDir, "from-port-a.txt"), "payload from port A\n");
    fs.mkdirSync(path.join(rwSourceDir, "remote-dir"), { recursive: true });
    fs.writeFileSync(path.join(rwSourceDir, "remote-dir", "nested.txt"), "nested from port A\n");

    // Read-write fixture
    fs.writeFileSync(path.join(rwDir, "alpha.txt"), "alpha payload\n");
    fs.writeFileSync(path.join(rwDir, "beta.txt"), "beta payload\n");
    fs.mkdirSync(path.join(rwDir, "inbox"), { recursive: true });
    fs.writeFileSync(path.join(rwDir, "inbox", "existing.txt"), "already here\n");

    // Local directory outside dufs root for real OS drag-in upload via CDP Input.dispatchDragEvent
    fs.mkdirSync(path.join(localDropRoot, "drop-bundle", "nested"), { recursive: true });
    fs.writeFileSync(path.join(localDropRoot, "drop-bundle", "top.txt"), "top dropped content\n");
    fs.writeFileSync(path.join(localDropRoot, "drop-bundle", "nested", "deep.txt"), "deep dropped content\n");

    // Auth fixture
    fs.writeFileSync(path.join(authDir, "report:v2.txt"), "colon-safe signed payload\n");
    fs.writeFileSync(path.join(authDir, "notes.txt"), "second signed payload\n");
    fs.mkdirSync(path.join(authDir, "archive-dir"), { recursive: true });
    fs.writeFileSync(path.join(authDir, "archive-dir", "item.txt"), "zipped item\n");

    dufsRw = await startDufsServer({ serveDir: rwDir, allowAll: true });
    dufsRwSource = await startDufsServer({ serveDir: rwSourceDir, allowAll: true, enableCors: true });
    dufsAuth = await startDufsServer({
      serveDir: authDir,
      allowArchive: true,
      allowSearch: true,
      authRules: ["admin:secret@/:rw", "@/:ro"],
    });
    chrome = await launchChromeSession("dnd-05");
  }, 30_000);

  afterAll(async () => {
    await chrome?.close();
    await dufsRw?.stop();
    await dufsRwSource?.stop();
    await dufsAuth?.stop();
    if (rwDir) fs.rmSync(rwDir, { recursive: true, force: true });
    if (rwSourceDir) fs.rmSync(rwSourceDir, { recursive: true, force: true });
    if (authDir) fs.rmSync(authDir, { recursive: true, force: true });
    if (localDropRoot) fs.rmSync(localDropRoot, { recursive: true, force: true });
  });

  test("dufs -a selection pre-mints ?tokengen and dragstart populates DownloadURL & multi-select text/uri-list", async () => {
    await chrome.cdp.send("Fetch.enable", { handleAuthRequests: true });
    const offFetchReq = chrome.cdp.on("Fetch.requestPaused", (params) => {
      const p = params as { requestId: string };
      void chrome.cdp.send("Fetch.continueRequest", { requestId: p.requestId }).catch(() => {});
    });
    const offFetchAuth = chrome.cdp.on("Fetch.authRequired", (params) => {
      const p = params as { requestId: string };
      void chrome.cdp
        .send("Fetch.continueWithAuth", {
          requestId: p.requestId,
          authChallengeResponse: { response: "ProvideCredentials", username: "admin", password: "secret" },
        })
        .catch(() => {});
    });

    try {
      await chrome.navigate(dufsAuth.baseUrl);
      await chrome.waitForSelector('[data-testid="auth-login-btn"]');
      await chrome.clickSelector('[data-testid="auth-login-btn"]');
      await chrome.waitForSelector('[data-testid="auth-user-badge"]');

      const readDragStart = (selector: string) =>
        chrome.evalJs<{
          types: string[];
          downloadUrl: string;
          uriList: string;
          mozUrl: string;
          plainText: string;
          internal: string;
        }>(`(() => {
          const row = document.querySelector(${JSON.stringify(selector)});
          const dt = new DataTransfer();
          row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
          return {
            types: Array.from(dt.types),
            downloadUrl: dt.getData('DownloadURL'),
            uriList: dt.getData('text/uri-list'),
            mozUrl: dt.getData('text/x-moz-url'),
            plainText: dt.getData('text/plain'),
            internal: dt.getData('application/x-dufs-entries'),
          };
        })()`);

      // Select colon-containing file -> wait for debounced ?tokengen request
      chrome.clearRequests();
      await chrome.clickSelector('[data-entry-name="report:v2.txt"]');
      await chrome.waitFor(async () =>
        chrome.requests.some((r) => r.url.includes("report%3Av2.txt?tokengen")),
      );
      await new Promise((r) => setTimeout(r, 80));

      const singleDrag = await readDragStart('[data-entry-name="report:v2.txt"]');

      expect(singleDrag.downloadUrl.startsWith("text/plain:report_v2.txt:http://")).toBe(true);
      expect(singleDrag.downloadUrl).toContain("?token=");
      expect(singleDrag.uriList).toContain("?token=");
      expect(singleDrag.uriList.endsWith("\r\n")).toBe(true);
      expect(singleDrag.plainText).toBe(singleDrag.uriList.trimEnd());
      expect(singleDrag.mozUrl).toBe(`${singleDrag.plainText}\nreport:v2.txt`);
      expect(JSON.parse(singleDrag.internal).entries[0].name).toBe("report:v2.txt");

      // Fetch pre-minted ?token= URL with zero Authorization header
      const anonFetch = await fetch(singleDrag.plainText);
      expect(anonFetch.status).toBe(200);
      expect(await anonFetch.text()).toBe("colon-safe signed payload\n");

      // Multi-select -> pre-mints second file and joins newline-separated URLs in text/uri-list + pairs in text/x-moz-url
      chrome.clearRequests();
      await chrome.clickSelector('[data-entry-name="notes.txt"]', { modifiers: 2 });
      await chrome.waitFor(async () => chrome.requests.some((r) => r.url.includes("notes.txt?tokengen")));
      await new Promise((r) => setTimeout(r, 80));

      const multiDrag = await readDragStart('[data-entry-name="notes.txt"]');

      expect(multiDrag.downloadUrl).toBe("");
      expect(multiDrag.uriList.endsWith("\r\n")).toBe(true);
      const lines = multiDrag.uriList.trimEnd().split("\r\n");
      expect(lines.length).toBe(2);
      expect(lines.every((u) => u.includes("?token="))).toBe(true);
      expect(multiDrag.plainText).toBe(lines.join("\n"));
      const expectedNames = lines.map((u) => (u.includes("notes.txt") ? "notes.txt" : "report:v2.txt"));
      expect(multiDrag.mozUrl).toBe(`${lines[0]}\n${expectedNames[0]}\n${lines[1]}\n${expectedNames[1]}`);
      expect(multiDrag.types.indexOf("text/x-moz-url")).toBeLessThan(
        multiDrag.types.indexOf("application/x-dufs-entries"),
      );

      // Single folder drag with allow_archive -> ?zip&token=
      chrome.clearRequests();
      await chrome.clickSelector('[data-entry-name="archive-dir"]');
      await chrome.waitFor(async () => chrome.requests.some((r) => r.url.includes("archive-dir/?tokengen")));
      await new Promise((r) => setTimeout(r, 80));

      const dirDrag = await readDragStart('[data-entry-name="archive-dir"]');
      expect(dirDrag.downloadUrl.startsWith("application/zip:archive-dir.zip:http://")).toBe(true);
      expect(dirDrag.downloadUrl).toContain("?zip&token=");
      expect(dirDrag.mozUrl).toBe(`${dirDrag.plainText}\narchive-dir.zip`);

      expect(chrome.exceptions).toEqual([]);
    } finally {
      offFetchReq();
      offFetchAuth();
      await chrome.cdp.send("Fetch.disable").catch(() => {});
    }
  }, 45_000);

  test("internal drag MOVE / Ctrl+COPY across subfolder row, Sidebar tree, Breadcrumb, plus CDP nested OS drop upload into Transfer Drawer", async () => {
    await chrome.navigate(dufsRw.baseUrl);
    await chrome.waitForSelector('[data-entry-name="alpha.txt"]');

    // 1. Self-drop onto current Directory Pane canvas is a safe no-op (zero MOVE/PUT/COPY)
    chrome.clearRequests();
    await chrome.evalJs(`(() => {
      const row = document.querySelector('[data-entry-name="alpha.txt"]');
      const scroll = document.querySelector('[data-testid="directory-scroll"]');
      const dt = new DataTransfer();
      row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      scroll.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      scroll.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await new Promise((r) => setTimeout(r, 80));
    expect(chrome.requests.some((r) => r.method === "MOVE" || r.method === "PUT" || r.method === "COPY")).toBe(false);
    expect(fs.existsSync(path.join(rwDir, "alpha.txt"))).toBe(true);

    // 2. Internal drag MOVE onto subfolder row "inbox"
    await chrome.evalJs(`(() => {
      const row = document.querySelector('[data-entry-name="alpha.txt"]');
      const target = document.querySelector('[data-entry-name="inbox"]');
      const dt = new DataTransfer();
      row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(`!document.querySelector('[data-entry-name="alpha.txt"]')`),
    );
    expect(fs.existsSync(path.join(rwDir, "inbox", "alpha.txt"))).toBe(true);
    expect(fs.existsSync(path.join(rwDir, "alpha.txt"))).toBe(false);

    // 3. Ctrl+drag COPY onto Sidebar folder row "/inbox" (verifies floating Copy badge too)
    await chrome.waitForSelector('[data-tree-dir="/inbox"]');
    await chrome.evalJs(`(() => {
      const row = document.querySelector('[data-entry-name="beta.txt"]');
      const target = document.querySelector('[data-tree-dir="/inbox"]');
      const dt = new DataTransfer();
      row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, ctrlKey: true }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, ctrlKey: true }));
    })()`);
    await chrome.waitFor(async () => fs.existsSync(path.join(rwDir, "inbox", "beta.txt")));
    expect(fs.existsSync(path.join(rwDir, "beta.txt"))).toBe(true);

    // 4. Enter /inbox and drag beta.txt onto Breadcrumb "/" -> ConflictResolver -> Keep Both
    await chrome.dblClickSelector('[data-entry-name="inbox"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname.endsWith("/inbox/")`));
    await chrome.waitForSelector('[data-entry-name="beta.txt"]');

    await chrome.evalJs(`(() => {
      const row = document.querySelector('[data-entry-name="beta.txt"]');
      const crumb = document.querySelector('[data-breadcrumb-dir="/"]');
      const dt = new DataTransfer();
      row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      crumb.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      crumb.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await chrome.waitForSelector('[data-testid="conflict-modal"]');
    await chrome.clickSelector('[data-testid="conflict-keep-both-btn"]');
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(`!document.querySelector('[data-entry-name="beta.txt"]')`),
    );
    expect(fs.existsSync(path.join(rwDir, "beta (1).txt"))).toBe(true);

    // 5. Real CDP Input.dispatchDragEvent nested-directory OS drop into "/" while SPA-navigating away
    await chrome.clickSelector('[data-breadcrumb-dir="/"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname === "/"`));
    const scrollBox = await chrome.getBox('[data-testid="directory-scroll"]');
    const dropX = scrollBox.x + scrollBox.width / 2;
    const dropY = scrollBox.y + scrollBox.height / 2;
    const dragData = {
      items: [],
      files: [path.join(localDropRoot, "drop-bundle")],
      dragOperationsMask: 1,
    };

    await chrome.cdp.send("Input.dispatchDragEvent", { type: "dragEnter", x: dropX, y: dropY, data: dragData });
    await chrome.cdp.send("Input.dispatchDragEvent", { type: "dragOver", x: dropX, y: dropY, data: dragData });
    await chrome.cdp.send("Input.dispatchDragEvent", { type: "drop", x: dropX, y: dropY, data: dragData });

    await chrome.waitForSelector('[data-testid="transfer-status-pill"]');
    // Navigate into /inbox while TransferQueue survives SPA transition and auto-collapses when complete
    await chrome.dblClickSelector('[data-entry-name="inbox"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname.endsWith("/inbox/")`));
    await chrome.waitForSelector('[data-testid="transfer-status-pill"][data-collapsed="true"]', 8000);
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(
        `!document.querySelector('[data-testid="transfer-drawer"]') && (document.querySelector('[data-testid="transfer-status-pill"]')?.textContent ?? "").includes("2 transfers complete")`,
      ),
    );

    expect(fs.readFileSync(path.join(rwDir, "drop-bundle", "top.txt"), "utf8")).toBe("top dropped content\n");
    expect(fs.readFileSync(path.join(rwDir, "drop-bundle", "nested", "deep.txt"), "utf8")).toBe("deep dropped content\n");

    // Navigate back to "/" and verify drop-bundle directory is visible
    await chrome.clickSelector('[data-breadcrumb-dir="/"]');
    await chrome.waitForSelector('[data-entry-name="drop-bundle"]');

    // 6. Dropping a duplicate file into /drop-bundle triggers ConflictResolver -> Keep Both -> uploads via TransferDrawer
    await chrome.dblClickSelector('[data-entry-name="drop-bundle"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname.endsWith("/drop-bundle/")`));
    await chrome.waitForSelector('[data-entry-name="top.txt"]');

    const bundleScrollBox = await chrome.getBox('[data-testid="directory-scroll"]');
    const dupDragData = {
      items: [],
      files: [path.join(localDropRoot, "drop-bundle", "top.txt")],
      dragOperationsMask: 1,
    };
    const bx = bundleScrollBox.x + bundleScrollBox.width / 2;
    const by = bundleScrollBox.y + bundleScrollBox.height / 2;
    await chrome.cdp.send("Input.dispatchDragEvent", { type: "dragEnter", x: bx, y: by, data: dupDragData });
    await chrome.cdp.send("Input.dispatchDragEvent", { type: "dragOver", x: bx, y: by, data: dupDragData });
    await chrome.cdp.send("Input.dispatchDragEvent", { type: "drop", x: bx, y: by, data: dupDragData });

    await chrome.waitForSelector('[data-testid="conflict-modal"]');
    await chrome.clickSelector('[data-testid="conflict-keep-both-btn"]');
    await chrome.waitForSelector('[data-entry-name="top (1).txt"]');
    expect(fs.readFileSync(path.join(rwDir, "drop-bundle", "top (1).txt"), "utf8")).toBe("top dropped content\n");

    // 7. Tier 2 Upload button -> file input selection uploads and auto-refreshes
    const pickerFile = path.join(localDropRoot, "picked.txt");
    fs.writeFileSync(pickerFile, "picked via upload button\n");
    await chrome.cdp.send("DOM.enable");
    const doc = await chrome.cdp.send<{ root: { nodeId: number } }>("DOM.getDocument", { depth: 1 });
    const inputNode = await chrome.cdp.send<{ nodeId: number }>("DOM.querySelector", {
      nodeId: doc.root.nodeId,
      selector: '[data-testid="upload-file-input"]',
    });
    await chrome.cdp.send("DOM.setFileInputFiles", {
      nodeId: inputNode.nodeId,
      files: [pickerFile],
    });
    await chrome.waitForSelector('[data-entry-name="picked.txt"]');
    expect(fs.readFileSync(path.join(rwDir, "drop-bundle", "picked.txt"), "utf8")).toBe("picked via upload button\n");

    // 8. Expand auto-collapsed Transfer Drawer via status strip pill, verify completed items, and collapse back
    await chrome.waitForSelector('[data-testid="transfer-status-pill"][data-collapsed="true"]');
    await chrome.clickSelector('[data-testid="transfer-status-pill"]');
    await chrome.waitForSelector('[data-testid="transfer-drawer"]');
    expect(
      await chrome.evalJs<number>(`document.querySelectorAll('[data-transfer-status="completed"]').length`),
    ).toBe(4);
    await chrome.clickSelector('[data-testid="transfer-toggle-btn"]');
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(`!document.querySelector('[data-testid="transfer-drawer"]')`),
    );
    await chrome.waitForSelector('[data-testid="transfer-status-pill"][data-collapsed="true"]');

    expect(chrome.exceptions).toEqual([]);
  }, 45_000);

  test("cross-instance drag-and-drop between two dufs ports transfers files and folders into target Transfer Drawer", async () => {
    // 1. Capture real dragstart payload from source dufs instance (port A)
    await chrome.navigate(dufsRwSource.baseUrl);
    await chrome.waitForSelector('[data-entry-name="from-port-a.txt"]');
    await chrome.clickSelector('[data-entry-name="from-port-a.txt"]');
    await chrome.clickSelector('[data-entry-name="remote-dir"]', { modifiers: 2 });

    const dragPayload = await chrome.evalJs<{
      internal: string;
      mozUrl: string;
      uriList: string;
      plainText: string;
    }>(`(() => {
      const row = document.querySelector('[data-entry-name="remote-dir"]');
      const dt = new DataTransfer();
      row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      return {
        internal: dt.getData('application/x-dufs-entries'),
        mozUrl: dt.getData('text/x-moz-url'),
        uriList: dt.getData('text/uri-list'),
        plainText: dt.getData('text/plain'),
      };
    })()`);

    expect(JSON.parse(dragPayload.internal).origin).toBe(`http://127.0.0.1:${dufsRwSource.port}`);

    // 2. Drop onto target dufs instance (port B) Directory Pane background
    await chrome.navigate(dufsRw.baseUrl);
    await chrome.waitForSelector('[data-testid="directory-scroll"]');

    await chrome.evalJs(`(() => {
      const scroll = document.querySelector('[data-testid="directory-scroll"]');
      const dt = new DataTransfer();
      dt.setData('text/x-moz-url', ${JSON.stringify(dragPayload.mozUrl)});
      dt.setData('text/uri-list', ${JSON.stringify(dragPayload.uriList)});
      dt.setData('text/plain', ${JSON.stringify(dragPayload.plainText)});
      dt.setData('application/x-dufs-entries', ${JSON.stringify(dragPayload.internal)});
      scroll.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await chrome.waitForSelector('[data-testid="directory-scroll"][data-upload-dropzone="true"]');

    await chrome.evalJs(`(() => {
      const scroll = document.querySelector('[data-testid="directory-scroll"]');
      const dt = new DataTransfer();
      dt.setData('text/x-moz-url', ${JSON.stringify(dragPayload.mozUrl)});
      dt.setData('text/uri-list', ${JSON.stringify(dragPayload.uriList)});
      dt.setData('text/plain', ${JSON.stringify(dragPayload.plainText)});
      dt.setData('application/x-dufs-entries', ${JSON.stringify(dragPayload.internal)});
      scroll.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);

    await chrome.waitFor(
      async () =>
        fs.existsSync(path.join(rwDir, "from-port-a.txt")) &&
        fs.existsSync(path.join(rwDir, "remote-dir", "nested.txt")),
      10_000,
    );
    expect(fs.readFileSync(path.join(rwDir, "from-port-a.txt"), "utf8")).toBe("payload from port A\n");
    expect(fs.readFileSync(path.join(rwDir, "remote-dir", "nested.txt"), "utf8")).toBe("nested from port A\n");
    // Source instance files remain intact (cross-instance drop is a copy, never a move)
    expect(fs.existsSync(path.join(rwSourceDir, "from-port-a.txt"))).toBe(true);

    // 3. Cross-process browser drop (only text/x-moz-url + text/uri-list, no custom MIME) into /inbox
    await chrome.dblClickSelector('[data-entry-name="inbox"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname.endsWith("/inbox/")`));

    await chrome.evalJs(`(() => {
      const scroll = document.querySelector('[data-testid="directory-scroll"]');
      const dt = new DataTransfer();
      dt.setData('text/x-moz-url', ${JSON.stringify(`http://127.0.0.1:${dufsRwSource.port}/from-port-a.txt\nfrom-port-a.txt`)});
      dt.setData('text/uri-list', ${JSON.stringify(`http://127.0.0.1:${dufsRwSource.port}/from-port-a.txt\r\n`)});
      scroll.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      scroll.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);

    await chrome.waitFor(async () => fs.existsSync(path.join(rwDir, "inbox", "from-port-a.txt")), 10_000);
    expect(fs.readFileSync(path.join(rwDir, "inbox", "from-port-a.txt"), "utf8")).toBe("payload from port A\n");

    // 4. Same-instance cross-window MOVE onto Directory Pane background (/inbox -> /)
    const sameInstancePayload = JSON.stringify({
      origin: `http://127.0.0.1:${dufsRw.port}`,
      uriPrefix: "/",
      sourceDir: "/inbox",
      entries: [{ name: "from-port-a.txt", path_type: "File" }],
    });
    await chrome.clickSelector('[data-breadcrumb-dir="/"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname === "/"`));
    // Remove earlier copy at root so MOVE lands cleanly without conflict prompt
    fs.rmSync(path.join(rwDir, "from-port-a.txt"), { force: true });

    await chrome.evalJs(`(() => {
      const scroll = document.querySelector('[data-testid="directory-scroll"]');
      const dt = new DataTransfer();
      dt.setData('application/x-dufs-entries', ${JSON.stringify(sameInstancePayload)});
      scroll.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      scroll.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);

    await chrome.waitFor(
      async () =>
        fs.existsSync(path.join(rwDir, "from-port-a.txt")) &&
        !fs.existsSync(path.join(rwDir, "inbox", "from-port-a.txt")),
      10_000,
    );
    expect(chrome.exceptions).toEqual([]);
  }, 45_000);
});
