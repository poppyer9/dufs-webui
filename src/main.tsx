import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/workbench.css";
import { App } from "./App";
import { WorkbenchStore } from "./state/workbenchStore";

function readIndexDataPayload(): string | null {
  const el = document.getElementById("index-data");
  if (!el) return null;
  const text = (el.textContent || el.innerHTML || "").trim();
  if (!text || text === "__INDEX_DATA__") return null;
  return text;
}

async function boot() {
  const store = new WorkbenchStore();
  const payload = readIndexDataPayload();
  if (payload) {
    await store.hydrateFromBase64(payload);
  } else {
    await store.navigateTo(window.location.pathname || "/", { pushHistory: false });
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
