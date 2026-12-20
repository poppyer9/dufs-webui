import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

export const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
export const DIST_DIR = path.join(REPO_ROOT, "dist");
export const SCRATCH_E2E_DIR = path.join(REPO_ROOT, ".scratch/e2e-tmp");

function resolveBinary(envKey: string, candidates: string[]): string {
  const fromEnv = process.env[envKey]?.trim();
  if (fromEnv) return fromEnv;
  for (const name of candidates) {
    const resolved = Bun.which(name);
    if (resolved) return resolved;
  }
  throw new Error(`Could not find ${candidates.join(" / ")}; set ${envKey} or add it to PATH.`);
}

export function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to acquire ephemeral port")));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function waitForOutput(proc: ChildProcess, pattern: RegExp, timeoutMs = 15000): Promise<RegExpMatchArray> {
  return new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => {
      reject(new Error(`Timeout waiting for ${pattern}; output:\n${buf}`));
    }, timeoutMs);
    const onData = (chunk: Buffer) => {
      buf += chunk.toString();
      const match = buf.match(pattern);
      if (match) {
        clearTimeout(timer);
        proc.stdout?.off("data", onData);
        proc.stderr?.off("data", onData);
        resolve(match);
      }
    };
    proc.stdout?.on("data", onData);
    proc.stderr?.on("data", onData);
  });
}

export interface DufsInstanceOptions {
  serveDir: string;
  allowAll?: boolean;
  allowUpload?: boolean;
  allowDelete?: boolean;
  allowSearch?: boolean;
  allowArchive?: boolean;
  enableCors?: boolean;
  pathPrefix?: string;
  authRules?: string[];
  assetsDir?: string;
}

export interface DufsInstance {
  port: number;
  baseUrl: string;
  stop: () => Promise<void>;
}

export async function startDufsServer(opts: DufsInstanceOptions): Promise<DufsInstance> {
  const port = await findFreePort();
  const prefix = opts.pathPrefix
    ? `/${opts.pathPrefix.replace(/^\/+|\/+$/g, "")}/`
    : "/";
  const args = [
    opts.serveDir,
    "--bind",
    "127.0.0.1",
    "--port",
    String(port),
    "--assets",
    opts.assetsDir ?? DIST_DIR,
  ];
  if (opts.allowAll) args.push("-A");
  if (opts.allowUpload) args.push("--allow-upload");
  if (opts.allowDelete) args.push("--allow-delete");
  if (opts.allowSearch) args.push("--allow-search");
  if (opts.allowArchive) args.push("--allow-archive");
  if (opts.enableCors) args.push("--enable-cors");
  if (opts.pathPrefix) {
    args.push("--path-prefix", opts.pathPrefix.replace(/^\/+|\/+$/g, ""));
  }
  for (const rule of opts.authRules ?? []) {
    args.push("-a", rule);
  }

  const dufsBin = resolveBinary("DUFS_BIN", ["dufs"]);
  const proc = spawn(dufsBin, args, {
    cwd: REPO_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const baseUrl = `http://127.0.0.1:${port}${prefix}`;
  const deadline = Date.now() + 10000;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(baseUrl);
      if (res.status < 500) {
        return {
          port,
          baseUrl,
          stop: async () => {
            if (!proc.killed) {
              proc.kill("SIGTERM");
              await new Promise<void>((resolve) => {
                proc.once("exit", () => resolve());
                setTimeout(() => {
                  if (!proc.killed) proc.kill("SIGKILL");
                  resolve();
                }, 1500);
              });
            }
          },
        };
      }
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 60));
  }

  proc.kill("SIGKILL");
  throw new Error(`dufs failed to become ready at ${baseUrl}: ${String(lastErr)}`);
}

export class CDPConnection {
  private ws: WebSocket;
  private id = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private listeners = new Map<string, Set<(params: unknown) => void>>();
  private ready: Promise<void>;

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = () => resolve();
      this.ws.onerror = (ev) => reject(new Error(`CDP WebSocket error: ${String(ev)}`));
    });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as {
        id?: number;
        result?: unknown;
        error?: unknown;
        method?: string;
        params?: unknown;
      };
      if (msg.id && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(JSON.stringify(msg.error)));
        else entry.resolve(msg.result);
      } else if (msg.method) {
        const set = this.listeners.get(msg.method);
        if (set) {
          for (const fn of set) fn(msg.params);
        }
      }
    };
  }

  on(method: string, handler: (params: unknown) => void): () => void {
    let set = this.listeners.get(method);
    if (!set) {
      set = new Set();
      this.listeners.set(method, set);
    }
    set.add(handler);
    return () => set!.delete(handler);
  }

  async send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    await this.ready;
    const id = ++this.id;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    this.ws.close();
  }
}

export interface ChromeSession {
  cdp: CDPConnection;
  baseHttpUrl: string;
  requests: Array<{ url: string; method: string }>;
  exceptions: string[];
  clearRequests: () => void;
  navigate: (url: string) => Promise<void>;
  evalJs: <T = unknown>(expr: string) => Promise<T>;
  waitFor: <T>(fn: () => Promise<T | false | null | undefined>, timeoutMs?: number) => Promise<T>;
  waitForSelector: (selector: string, timeoutMs?: number) => Promise<void>;
  getBox: (selector: string) => Promise<{ x: number; y: number; width: number; height: number }>;
  clickSelector: (selector: string, opts?: { modifiers?: number; button?: "left" | "middle" | "right" }) => Promise<void>;
  dblClickSelector: (selector: string) => Promise<void>;
  dragPoints: (x1: number, y1: number, x2: number, y2: number, modifiers?: number) => Promise<void>;
  pressKey: (key: string, opts?: { code?: string; keyCode?: number; modifiers?: number }) => Promise<void>;
  typeText: (text: string) => Promise<void>;
  listTargets: () => Promise<Array<{ id: string; type: string; url: string; title: string }>>;
  close: () => Promise<void>;
}

const KEY_CODES: Record<string, { code: string; keyCode: number; text?: string }> = {
  Backspace: { code: "Backspace", keyCode: 8 },
  Tab: { code: "Tab", keyCode: 9 },
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Escape: { code: "Escape", keyCode: 27 },
  " ": { code: "Space", keyCode: 32 },
  PageUp: { code: "PageUp", keyCode: 33 },
  PageDown: { code: "PageDown", keyCode: 34 },
  End: { code: "End", keyCode: 35 },
  Home: { code: "Home", keyCode: 36 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  Delete: { code: "Delete", keyCode: 46 },
  F2: { code: "F2", keyCode: 113 },
  "/": { code: "Slash", keyCode: 191 },
};

export async function launchChromeSession(name = "session"): Promise<ChromeSession> {
  fs.mkdirSync(SCRATCH_E2E_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(SCRATCH_E2E_DIR, `chrome-${name}-`));

  const chromeBin = resolveBinary("CHROME_BIN", [
    "google-chrome-stable",
    "google-chrome",
    "chromium",
    "chromium-browser",
  ]);
  const chromeProc = spawn(
    chromeBin,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--window-size=1440,900",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  let cdp: CDPConnection | undefined;
  try {
    const match = await waitForOutput(chromeProc, /DevTools listening on (ws:\/\/[^\s]+)/, 15000);
    const browserWs = match[1];
    const baseHttpUrl = browserWs.replace(/^ws:/, "http:").replace(/\/devtools\/browser\/.*$/, "");
    const targets = (await (await fetch(`${baseHttpUrl}/json/list`)).json()) as Array<{
      type: string;
      webSocketDebuggerUrl: string;
    }>;
    const pageTarget = targets.find((t) => t.type === "page") ?? targets[0];
    cdp = new CDPConnection(pageTarget.webSocketDebuggerUrl);

    const requests: Array<{ url: string; method: string }> = [];
    const exceptions: string[] = [];

    cdp.on("Network.requestWillBeSent", (params) => {
      const p = params as { request?: { url: string; method: string } };
      if (p.request) requests.push({ url: p.request.url, method: p.request.method });
    });
    cdp.on("Runtime.exceptionThrown", (params) => {
      exceptions.push(JSON.stringify(params));
    });

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const evalJs = async <T = unknown>(expr: string): Promise<T> => {
      const res = await cdp!.send<{ result: { value: T }; exceptionDetails?: unknown }>("Runtime.evaluate", {
        expression: expr,
        returnByValue: true,
        awaitPromise: true,
      });
      if (res.exceptionDetails) {
        throw new Error(`Runtime.evaluate exception: ${JSON.stringify(res.exceptionDetails)}`);
      }
      return res.result.value;
    };

    const waitFor = async <T>(fn: () => Promise<T | false | null | undefined>, timeoutMs = 6000): Promise<T> => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const val = await fn();
        if (val) return val;
        await new Promise((r) => setTimeout(r, 40));
      }
      throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
    };

    const waitForSelector = async (selector: string, timeoutMs = 6000): Promise<void> => {
      await waitFor(
        () => evalJs<boolean>(`Boolean(document.querySelector(${JSON.stringify(selector)}))`),
        timeoutMs,
      );
    };

    const getBox = async (selector: string) => {
      const box = await evalJs<{ x: number; y: number; width: number; height: number } | null>(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      })()`);
      if (!box) throw new Error(`Element not found for selector: ${selector}`);
      return box;
    };

    const clickSelector = async (
      selector: string,
      opts?: { modifiers?: number; button?: "left" | "middle" | "right" },
    ) => {
      const box = await getBox(selector);
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const button = opts?.button ?? "left";
      const modifiers = opts?.modifiers ?? 0;
      const buttons = button === "middle" ? 4 : button === "right" ? 2 : 1;
      await cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
      await cdp!.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, buttons, clickCount: 1, modifiers });
      await cdp!.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, buttons: 0, clickCount: 1, modifiers });
    };

    const dblClickSelector = async (selector: string) => {
      const box = await getBox(selector);
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await cdp!.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
      await cdp!.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
      await cdp!.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 2 });
      await cdp!.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 2 });
    };

    const dragPoints = async (x1: number, y1: number, x2: number, y2: number, modifiers = 0) => {
      await cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1, y: y1, modifiers });
      await cdp!.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x1, y: y1, button: "left", buttons: 1, clickCount: 1, modifiers });
      const steps = 6;
      for (let i = 1; i <= steps; i++) {
        const mx = x1 + ((x2 - x1) * i) / steps;
        const my = y1 + ((y2 - y1) * i) / steps;
        await cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: mx, y: my, buttons: 1, modifiers });
      }
      await cdp!.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x2, y: y2, button: "left", buttons: 0, clickCount: 1, modifiers });
    };

    const pressKey = async (key: string, opts?: { code?: string; keyCode?: number; modifiers?: number }) => {
      const mapped = KEY_CODES[key] ?? {
        code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
        keyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0,
      };
      const code = opts?.code ?? mapped.code;
      const windowsVirtualKeyCode = opts?.keyCode ?? mapped.keyCode;
      const modifiers = opts?.modifiers ?? 0;
      const text = mapped.text ?? (key.length === 1 && !(modifiers & 6) ? key : undefined);
      await cdp!.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key,
        code,
        windowsVirtualKeyCode,
        modifiers,
        text,
      });
      await cdp!.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key,
        code,
        windowsVirtualKeyCode,
        modifiers,
      });
    };

    const typeText = async (text: string) => {
      await cdp!.send("Input.insertText", { text });
    };

    return {
      cdp,
      baseHttpUrl,
      requests,
      exceptions,
      clearRequests: () => {
        requests.length = 0;
      },
      navigate: async (url: string) => {
        await cdp!.send("Page.navigate", { url });
        await waitForSelector('[data-testid="workbench-shell"]', 8000);
      },
      evalJs,
      waitFor,
      waitForSelector,
      getBox,
      clickSelector,
      dblClickSelector,
      dragPoints,
      pressKey,
      typeText,
      listTargets: async () => (await (await fetch(`${baseHttpUrl}/json/list`)).json()) as Array<{ id: string; type: string; url: string; title: string }>,
      close: async () => {
        try {
          cdp?.close();
        } catch {
          // ignore
        }
        if (!chromeProc.killed) {
          chromeProc.kill("SIGTERM");
          await new Promise<void>((resolve) => {
            chromeProc.once("exit", () => resolve());
            setTimeout(() => {
              if (!chromeProc.killed) chromeProc.kill("SIGKILL");
              resolve();
            }, 1500);
          });
        }
        fs.rmSync(profileDir, { recursive: true, force: true });
      },
    };
  } catch (err) {
    try {
      cdp?.close();
    } catch {
      // ignore
    }
    if (!chromeProc.killed) chromeProc.kill("SIGKILL");
    fs.rmSync(profileDir, { recursive: true, force: true });
    throw err;
  }
}
