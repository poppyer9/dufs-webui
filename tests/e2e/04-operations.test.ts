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

describe("Ticket 04 E2E: File operations, Clipboard recursive copy, ConflictResolver, ContextMenu, Search, and Auth", () => {
  let rwDir: string;
  let authDir: string;
  let dufsRw: DufsInstance;
  let dufsAuth: DufsInstance;
  let chrome: ChromeSession;

  beforeAll(async () => {
    if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
      throw new Error("dist/index.html missing — run `bun run build` before E2E tests");
    }

    fs.mkdirSync(SCRATCH_E2E_DIR, { recursive: true });
    rwDir = fs.mkdtempSync(path.join(SCRATCH_E2E_DIR, "fixture-04-rw-"));
    authDir = fs.mkdtempSync(path.join(SCRATCH_E2E_DIR, "fixture-04-auth-"));

    // Read-write fixture
    fs.writeFileSync(path.join(rwDir, "report.pdf"), "%PDF-1.4\n%%EOF\n");
    fs.writeFileSync(path.join(rwDir, ".gitignore"), "node_modules/\n");
    fs.writeFileSync(path.join(rwDir, "dup-a.txt"), "root-a\n");
    fs.writeFileSync(path.join(rwDir, "dup-b.txt"), "root-b\n");

    fs.mkdirSync(path.join(rwDir, "src-tree", "nested"), { recursive: true });
    fs.writeFileSync(path.join(rwDir, "src-tree", "top.txt"), "top content\n");
    fs.writeFileSync(path.join(rwDir, "src-tree", "nested", "deep.log"), "deep log payload\n");

    fs.mkdirSync(path.join(rwDir, "dest-box"), { recursive: true });
    fs.writeFileSync(path.join(rwDir, "dest-box", "dup-a.txt"), "existing-a\n");
    fs.writeFileSync(path.join(rwDir, "dest-box", "dup-b.txt"), "existing-b\n");
    fs.writeFileSync(path.join(rwDir, "dest-box", "summary.pdf"), "existing-pdf\n");

    fs.mkdirSync(path.join(rwDir, "batch-dl"), { recursive: true });
    for (let i = 1; i <= 11; i++) {
      fs.writeFileSync(path.join(rwDir, "batch-dl", `f${String(i).padStart(2, "0")}.txt`), `file-${i}\n`);
    }

    // Auth fixture: admin rw, anonymous ro, plus a read-only subpath for mixed permission tests
    fs.writeFileSync(path.join(authDir, "secret.txt"), "confidential payload\n");
    fs.mkdirSync(path.join(authDir, "locked-sub"), { recursive: true });
    fs.writeFileSync(path.join(authDir, "locked-sub", "pin.txt"), "pinned\n");

    dufsRw = await startDufsServer({ serveDir: rwDir, allowAll: true });
    dufsAuth = await startDufsServer({
      serveDir: authDir,
      allowSearch: true,
      allowArchive: true,
      authRules: ["admin:secret@/:rw", "@/:ro"],
    });
    chrome = await launchChromeSession("ops-04");
  }, 30_000);

  afterAll(async () => {
    await chrome?.close();
    await dufsRw?.stop();
    await dufsAuth?.stop();
    if (rwDir) fs.rmSync(rwDir, { recursive: true, force: true });
    if (authDir) fs.rmSync(authDir, { recursive: true, force: true });
  });

  test("Shift+N New Folder, New File, F2 stem-aware rename, Delete modal, Clipboard recursive copy, ConflictResolver, ContextMenu, and Recursive Search", async () => {
    await chrome.navigate(dufsRw.baseUrl);
    await chrome.waitForSelector('[data-entry-name="report.pdf"]');

    // 1. Shift+N -> New Folder (MKCOL)
    await chrome.pressKey("N", { modifiers: 8 });
    await chrome.waitForSelector('[data-testid="new-folder-modal"]');
    await chrome.typeText("alpha");
    await chrome.pressKey("Enter");
    await chrome.waitForSelector('[data-entry-name="alpha"]');
    expect(fs.existsSync(path.join(rwDir, "alpha"))).toBe(true);

    // 2. New File button -> creates empty file
    await chrome.clickSelector('[data-testid="new-file-btn"]');
    await chrome.waitForSelector('[data-testid="new-file-modal"]');
    await chrome.typeText("scratch.txt");
    await chrome.pressKey("Enter");
    await chrome.waitForSelector('[data-entry-name="scratch.txt"]');
    expect(fs.existsSync(path.join(rwDir, "scratch.txt"))).toBe(true);

    // 3. F2 stem-aware inline rename on report.pdf -> selects [0, 6) ("report"), keeps ".pdf"
    await chrome.clickSelector('[data-entry-name="report.pdf"]');
    await chrome.pressKey("F2");
    await chrome.waitForSelector('[data-testid="inline-rename-input"]');
    const selRange = await chrome.evalJs<[number, number]>(
      `(() => { const el = document.querySelector('[data-testid="inline-rename-input"]'); return [el.selectionStart, el.selectionEnd]; })()`,
    );
    expect(selRange).toEqual([0, 6]);
    await chrome.typeText("summary");
    await chrome.pressKey("Enter");
    await chrome.waitForSelector('[data-entry-name="summary.pdf"]');
    expect(fs.existsSync(path.join(rwDir, "summary.pdf"))).toBe(true);
    expect(fs.existsSync(path.join(rwDir, "report.pdf"))).toBe(false);

    // F2 on dotfile .gitignore selects full name, Esc cancels
    await chrome.clickSelector('[data-entry-name=".gitignore"]');
    await chrome.pressKey("F2");
    await chrome.waitForSelector('[data-testid="inline-rename-input"]');
    const dotRange = await chrome.evalJs<[number, number]>(
      `(() => { const el = document.querySelector('[data-testid="inline-rename-input"]'); return [el.selectionStart, el.selectionEnd]; })()`,
    );
    expect(dotRange).toEqual([0, 10]);
    await chrome.pressKey("Escape");
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(`!document.querySelector('[data-testid="inline-rename-input"]')`),
    );

    // 4. Ctrl+C / Ctrl+V recursive directory copy (src-tree -> dest-box)
    await chrome.clickSelector('[data-entry-name="src-tree"]');
    await chrome.pressKey("c", { modifiers: 2 });
    await chrome.dblClickSelector('[data-entry-name="dest-box"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname.endsWith("/dest-box/")`));
    await chrome.pressKey("v", { modifiers: 2 });
    await chrome.waitForSelector('[data-entry-name="src-tree"]');
    expect(fs.existsSync(path.join(rwDir, "dest-box", "src-tree", "nested", "deep.log"))).toBe(true);
    expect(fs.existsSync(path.join(rwDir, "src-tree", "nested", "deep.log"))).toBe(true);

    // Copy-into-self rejection check: clipboard still holds /src-tree, navigate into /src-tree and try Ctrl+V
    await chrome.clickSelector('[data-breadcrumb-dir="/"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname === "/"`));
    await chrome.waitForSelector('[data-entry-name="src-tree"]');
    await chrome.dblClickSelector('[data-entry-name="src-tree"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname === "/src-tree/"`));
    await chrome.pressKey("v", { modifiers: 2 });
    await chrome.waitForSelector('[data-testid="error-banner"]');
    const cycleErr = await chrome.evalJs<string>(`document.querySelector('[data-testid="error-banner"]').innerText`);
    expect(cycleErr.toLowerCase()).toContain("itself or a subfolder");

    // 5. Batch copy with ConflictResolver (Keep Both + Apply to all)
    await chrome.clickSelector('[data-breadcrumb-dir="/"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname === "/"`));
    await chrome.waitForSelector('[data-entry-name="dup-a.txt"]');
    await chrome.clickSelector('[data-entry-name="dup-a.txt"]');
    await chrome.clickSelector('[data-entry-name="dup-b.txt"]', { modifiers: 2 });
    await chrome.clickSelector('[data-entry-name="summary.pdf"]', { modifiers: 2 });
    await chrome.pressKey("c", { modifiers: 2 });

    await chrome.dblClickSelector('[data-entry-name="dest-box"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname.endsWith("/dest-box/")`));
    await chrome.pressKey("v", { modifiers: 2 });
    await chrome.waitForSelector('[data-testid="conflict-modal"]');
    await chrome.clickSelector('[data-testid="conflict-apply-all"]');
    await chrome.clickSelector('[data-testid="conflict-keep-both-btn"]');

    await chrome.waitForSelector('[data-entry-name="dup-a (1).txt"]');
    await chrome.waitForSelector('[data-entry-name="dup-b (1).txt"]');
    await chrome.waitForSelector('[data-entry-name="summary (1).pdf"]');
    expect(fs.existsSync(path.join(rwDir, "dest-box", "dup-a (1).txt"))).toBe(true);
    expect(fs.existsSync(path.join(rwDir, "dest-box", "summary (1).pdf"))).toBe(true);

    // Also verify Overwrite and Skip via ConflictResolver (clipboard still has dup-a.txt, dup-b.txt, summary.pdf)
    await chrome.pressKey("v", { modifiers: 2 });
    await chrome.waitForSelector('[data-testid="conflict-modal"]');
    await chrome.clickSelector('[data-testid="conflict-overwrite-btn"]'); // overwrite dup-a.txt
    await chrome.waitForSelector('[data-testid="conflict-modal"]');
    await chrome.clickSelector('[data-testid="conflict-apply-all"]');
    await chrome.clickSelector('[data-testid="conflict-skip-btn"]'); // skip dup-b.txt & summary.pdf
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(`!document.querySelector('[data-testid="conflict-modal"]')`),
    );
    expect(fs.readFileSync(path.join(rwDir, "dest-box", "dup-a.txt"), "utf8")).toBe("root-a\n");
    expect(fs.readFileSync(path.join(rwDir, "dest-box", "dup-b.txt"), "utf8")).toBe("existing-b\n");

    // 6. Ctrl+X / Ctrl+V cut-move (dup-a (1).txt -> /alpha) + Delete modal (Esc then Enter)
    await chrome.clickSelector('[data-entry-name="dup-a (1).txt"]');
    await chrome.pressKey("x", { modifiers: 2 });
    await chrome.waitForSelector('[data-entry-name="dup-a (1).txt"][data-cut="true"]');
    await chrome.clickSelector('[data-breadcrumb-dir="/"]');
    await chrome.waitForSelector('[data-entry-name="alpha"]');
    await chrome.dblClickSelector('[data-entry-name="alpha"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname.endsWith("/alpha/")`));
    await chrome.pressKey("v", { modifiers: 2 });
    await chrome.waitForSelector('[data-entry-name="dup-a (1).txt"]');
    expect(fs.existsSync(path.join(rwDir, "alpha", "dup-a (1).txt"))).toBe(true);
    expect(fs.existsSync(path.join(rwDir, "dest-box", "dup-a (1).txt"))).toBe(false);

    await chrome.clickSelector('[data-entry-name="dup-a (1).txt"]');
    await chrome.pressKey("Delete");
    await chrome.waitForSelector('[data-testid="delete-confirm-modal"]');
    await chrome.pressKey("Escape");
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(`!document.querySelector('[data-testid="delete-confirm-modal"]')`),
    );
    expect(fs.existsSync(path.join(rwDir, "alpha", "dup-a (1).txt"))).toBe(true);

    await chrome.pressKey("Delete");
    await chrome.waitForSelector('[data-testid="delete-confirm-modal"]');
    await chrome.pressKey("Enter");
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(`!document.querySelector('[data-entry-name="dup-a (1).txt"]')`),
    );
    expect(fs.existsSync(path.join(rwDir, "alpha", "dup-a (1).txt"))).toBe(false);

    // 7. Right-click Context Menu (DirectoryPane, Sidebar tree/pinned, LocationBar breadcrumb) & >10 batch download confirmation
    await chrome.clickSelector('[data-breadcrumb-dir="/"]');
    await chrome.waitForSelector('[data-entry-name="batch-dl"]');
    await chrome.waitForSelector('[data-tree-dir="/batch-dl"]');
    await chrome.clickSelector('[data-tree-dir="/batch-dl"]', { button: "right" });
    await chrome.waitForSelector('[data-testid="context-menu"]');
    await chrome.clickSelector('[data-ctx-action="pin"]');
    await chrome.waitForSelector('[data-pin-dir="/batch-dl"]');
    await chrome.clickSelector('[data-pin-dir="/batch-dl"]', { button: "right" });
    await chrome.waitForSelector('[data-testid="context-menu"]');
    await chrome.clickSelector('[data-ctx-action="open"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname.endsWith("/batch-dl/")`));
    await chrome.clickSelector('[data-breadcrumb-dir="/batch-dl"]', { button: "right" });
    await chrome.waitForSelector('[data-testid="context-menu"]');
    await chrome.clickSelector('[data-ctx-action="pin"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`!document.querySelector('[data-pin-dir="/batch-dl"]')`));

    await chrome.waitForSelector('[data-entry-name="f01.txt"]');
    await chrome.pressKey("a", { modifiers: 2 });
    await chrome.clickSelector('[data-entry-name="f01.txt"]', { button: "right" });
    await chrome.waitForSelector('[data-testid="context-menu"]');
    await chrome.clickSelector('[data-ctx-action="download"]');
    await chrome.waitForSelector('[data-testid="batch-download-modal"]');
    await chrome.pressKey("Escape");

    // 8. Recursive Search (Ctrl+K & Ctrl+Shift+F; Ctrl+F stays unbound) + Reveal in Directory
    await chrome.clickSelector('[data-breadcrumb-dir="/"]');
    await chrome.waitForSelector('[data-entry-name="src-tree"]');
    await chrome.pressKey("f", { modifiers: 2 }); // Ctrl+F must NOT open search modal
    expect(await chrome.evalJs<boolean>(`Boolean(document.querySelector('[data-testid="search-modal"]'))`)).toBe(false);

    await chrome.pressKey("k", { modifiers: 2 });
    await chrome.waitForSelector('[data-testid="search-modal"]');
    await chrome.typeText("deep.log");
    await chrome.pressKey("Enter");
    await chrome.waitForSelector('[data-testid="search-results-banner"]');
    await chrome.waitForSelector('[data-entry-name="src-tree/nested/deep.log"]');

    await chrome.clickSelector('[data-entry-name="src-tree/nested/deep.log"]');
    await chrome.waitFor(() =>
      chrome.evalJs<boolean>(
        `document.querySelector('[data-testid="preview-stage"]')?.innerText.includes("deep log payload")`,
      ),
    );
    await chrome.clickSelector('[data-testid="inspector-reveal-btn"]');
    await chrome.waitFor(() => chrome.evalJs<boolean>(`location.pathname.endsWith("/src-tree/nested/")`));
    await chrome.waitForSelector('[data-entry-name="deep.log"][data-selected="true"]');

    // Ctrl+Shift+F also opens Search modal
    await chrome.pressKey("F", { modifiers: 10 }); // Ctrl (2) + Shift (8) = 10
    await chrome.waitForSelector('[data-testid="search-modal"]');
    await chrome.pressKey("Escape");

    expect(chrome.exceptions).toEqual([]);
  }, 45_000);

  test("dufs -a auth: Login (CHECKAUTH), disabled context-menu reasons when read-only, ?tokengen Copy Signed Link, and Logout", async () => {
    // Enable CDP Fetch auth interception for browser Basic/Digest login prompt
    let provideCredentials = true;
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
          authChallengeResponse: provideCredentials
            ? { response: "ProvideCredentials", username: "admin", password: "secret" }
            : { response: "CancelAuth" },
        })
        .catch(() => {});
    });

    try {
      await chrome.navigate(dufsAuth.baseUrl);
      await chrome.waitForSelector('[data-testid="auth-login-btn"]');

      // Anonymous read-only context menu shows disabled actions with exact explanation
      await chrome.clickSelector('[data-entry-name="secret.txt"]', { button: "right" });
      await chrome.waitForSelector('[data-testid="context-menu"]');
      const disabledReason = await chrome.evalJs<string>(
        `document.querySelector('[data-ctx-action="delete"]')?.innerText ?? ""`,
      );
      expect(disabledReason.toLowerCase()).toContain("entry is read-only");
      await chrome.pressKey("Escape");

      // Click Login -> triggers CHECKAUTH?login -> Fetch.authRequired supplies admin:secret
      provideCredentials = true;
      await chrome.clickSelector('[data-testid="auth-login-btn"]');
      await chrome.waitForSelector('[data-testid="auth-user-badge"]');
      const userText = await chrome.evalJs<string>(`document.querySelector('[data-testid="auth-user-badge"]').innerText`);
      expect(userText).toContain("admin");

      // Copy Signed Link (?tokengen) -> fetches ?tokengen and creates verifiable ?token= download URL
      await chrome.clickSelector('[data-entry-name="secret.txt"]');
      await chrome.waitForSelector('[data-testid="inspector-signed-link-btn"]');
      await chrome.clickSelector('[data-testid="inspector-signed-link-btn"]');
      await chrome.waitForSelector('[data-testid="status-notice"]');
      const signedUrl = await chrome.evalJs<string>(
        `document.querySelector('[data-testid="status-notice"]').getAttribute('data-notice-detail')`,
      );
      expect(signedUrl).toContain("?token=");

      // Verify signed URL actually downloads anonymously without Authorization header
      const tokenRes = await fetch(signedUrl);
      expect(tokenRes.status).toBe(200);
      expect(await tokenRes.text()).toBe("confidential payload\n");

      // Logout -> XHR LOGOUT clears browser auth cache and returns to guest read-only
      provideCredentials = false;
      await chrome.clickSelector('[data-testid="auth-logout-btn"]');
      await chrome.waitForSelector('[data-testid="auth-login-btn"]');
      expect(await chrome.evalJs<boolean>(`Boolean(document.querySelector('[data-testid="auth-user-badge"]'))`)).toBe(false);

      expect(chrome.exceptions).toEqual([]);
    } finally {
      offFetchReq();
      offFetchAuth();
      await chrome.cdp.send("Fetch.disable").catch(() => {});
    }
  }, 45_000);
});
