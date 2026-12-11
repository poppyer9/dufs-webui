import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/workbench.css";
import { App } from "./App";
import { DufsClient, normalizeDirPath } from "./api/dufsClient";
import { WorkbenchStore } from "./state/workbenchStore";

function readIndexDataPayload(): string | null {
  const el = document.getElementById("index-data");
  if (!el) return null;
  const text = (el.textContent || el.innerHTML || "").trim();
  if (!text || text === "__INDEX_DATA__") return null;
  return text;
}

function readDemoPath(search: string): string {
  const raw = new URLSearchParams(search).get("path");
  return raw ? normalizeDirPath(raw) : "/";
}

async function createStore(): Promise<{ store: WorkbenchStore; initialPath: string | null }> {
  if (import.meta.env.MODE === "demo") {
    try {
      if (!localStorage.getItem("dufs_pinned_dirs")) {
        localStorage.setItem("dufs_pinned_dirs", JSON.stringify(["/", "/experiments/run-04-distill"]));
      }
    } catch {
      // Ignore storage restrictions
    }
    const { DemoDufsTransport } = await import("./demo/demoTransport");
    const client = new DufsClient({ transport: new DemoDufsTransport() });
    const store = new WorkbenchStore({
      client,
      pushHistory: (_url, dirHref) => {
        if (typeof window === "undefined" || !window.history?.pushState) return;
        const base = window.location.pathname;
        const nextUrl = dirHref === "/" ? base : `${base}?path=${encodeURIComponent(dirHref)}`;
        window.history.pushState({ dirHref }, "", nextUrl);
      },
      parsePopState: (_pathname, search) => readDemoPath(search),
    });
    return { store, initialPath: readDemoPath(window.location.search) };
  }

  return { store: new WorkbenchStore(), initialPath: null };
}

async function boot() {
  const { store, initialPath } = await createStore();
  const payload = initialPath ? null : readIndexDataPayload();
  if (payload) {
    await store.hydrateFromBase64(payload);
  } else {
    await store.navigateTo(initialPath ?? (window.location.pathname || "/"), { pushHistory: false });
  }

  const rootEl = document.getElementById("root");
  if (!rootEl) throw new Error("Missing #root mount element");
  createRoot(rootEl).render(
    <StrictMode>
      <App store={store} />
    </StrictMode>,
  );
}

void boot();
