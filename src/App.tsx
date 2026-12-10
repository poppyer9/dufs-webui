import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUp,
  Copy,
  Download,
  Filter,
  FolderPlus,
  LayoutGrid,
  List,
  Moon,
  PanelLeft,
  PanelRight,
  Scissors,
  Search,
  Sun,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { isDirEntry, joinDirAndName, type Entry } from "./api/dufsClient";
import { DirectoryPane } from "./components/DirectoryPane";
import { InspectorSlot } from "./components/InspectorSlot";
import { LocationBar } from "./components/LocationBar";
import { Sidebar } from "./components/Sidebar";
import { isEditableCandidate } from "./preview/fileClassify";
import { PreviewEngine } from "./preview/PreviewEngine";
import { QuickLookModal } from "./preview/QuickLookModal";
import { useWorkbenchState, type WorkbenchStore } from "./state/workbenchStore";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

export function App({ store }: { store: WorkbenchStore }) {
  const state = useWorkbenchState(store);
  const previewEngine = useMemo(() => new PreviewEngine(store.client), [store]);
  const [locationEditing, setLocationEditing] = useState(false);
  const [quickLook, setQuickLook] = useState<{ open: boolean; activeName: string | null; editing: boolean }>({
    open: false,
    activeName: null,
    editing: false,
  });
  const filterRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const quickLookOpenRef = useRef(false);
  const editorDirtyRef = useRef(false);
  quickLookOpenRef.current = quickLook.open;

  // Hydrate direct ?view or ?edit deep-link boots once parent directory loads
  useEffect(() => {
    const pending = state.pendingEntryOpen;
    if (!pending || state.loading) return;
    const match = state.directory.paths.find((item) => item.name === pending.targetName);
    store.setPendingEntryOpen(null);
    if (!match) return;
    setQuickLook({
      open: true,
      activeName: match.name,
      editing: pending.action === "edit",
    });
  }, [state.pendingEntryOpen, state.loading, state.directory.paths, store]);

  useEffect(() => {
    const onPopState = () => {
      if (editorDirtyRef.current && !window.confirm("You have unsaved changes. Leave this page anyway?")) {
        window.history.pushState({ dirHref: store.getState().directory.href }, "", store.client.dirUrl(store.getState().directory.href));
        return;
      }
      setQuickLook({ open: false, activeName: null, editing: false });
      void store.handlePopState(window.location.pathname);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [store]);

  // Keep keyboard-focused row visible inside virtualized scroll container
  useEffect(() => {
    const focused = state.selection.focusedName;
    const container = scrollRef.current;
    if (!focused || !container) return;
    const visible = store.getVisibleNames();
    const idx = visible.indexOf(focused);
    if (idx === -1) return;

    if (state.viewMode === "details") {
      const rowTop = 30 + idx * 32;
      const rowBottom = rowTop + 32;
      if (rowTop < container.scrollTop + 30) {
        container.scrollTop = Math.max(0, rowTop - 30);
      } else if (rowBottom > container.scrollTop + container.clientHeight) {
        container.scrollTop = rowBottom - container.clientHeight;
      }
    } else {
      const cols = Math.max(1, Math.floor((container.clientWidth - 32 + 12) / (164 + 12)));
      const row = Math.floor(idx / cols);
      const tileTop = 16 + row * (146 + 12);
      const tileBottom = tileTop + 146;
      if (tileTop < container.scrollTop) {
        container.scrollTop = tileTop;
      } else if (tileBottom > container.scrollTop + container.clientHeight) {
        container.scrollTop = tileBottom - container.clientHeight;
      }
    }
  }, [state.selection.focusedName, state.viewMode, store]);

  const openEntry = (entry: Entry) => {
    if (isDirEntry(entry)) {
      void store.navigateTo(joinDirAndName(state.directory.href, entry.name));
    } else {
      setQuickLook({ open: true, activeName: entry.name, editing: false });
    }
  };

  const openQuickLookOn = (entryName: string, editing = false) => {
    setQuickLook({ open: true, activeName: entryName, editing });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        setLocationEditing(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        store.toggleSidebar();
        return;
      }
      if ((e.ctrlKey && e.key.toLowerCase() === "i") || (e.altKey && e.key.toLowerCase() === "i")) {
        e.preventDefault();
        store.toggleInspector();
        return;
      }
      if (e.altKey && e.key === "1") {
        e.preventDefault();
        store.setViewMode("details");
        return;
      }
      if (e.altKey && e.key === "2") {
        e.preventDefault();
        store.setViewMode("icons");
        return;
      }
      if (e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        void store.goUp();
        return;
      }

      if (isTypingTarget(e.target)) {
        if (e.key === "Escape" && e.target === filterRef.current) {
          store.setFilter("");
          filterRef.current?.blur();
        }
        return;
      }

      if (e.key === " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (quickLookOpenRef.current) return;
        const cur = store.getState();
        const targetName =
          cur.selection.focusedName ??
          (cur.selection.selectedNames.size > 0 ? [...cur.selection.selectedNames][0] : null);
        if (targetName) {
          e.preventDefault();
          openQuickLookOn(targetName, false);
        }
        return;
      }
      if (e.key.toLowerCase() === "e" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (quickLookOpenRef.current) return;
        const cur = store.getState();
        const targetName =
          cur.selection.focusedName ??
          (cur.selection.selectedNames.size === 1 ? [...cur.selection.selectedNames][0] : null);
        if (!targetName) return;
        const targetEntry = store.getVisibleEntries().find((item) => item.name === targetName);
        if (targetEntry && isEditableCandidate(targetEntry, false)) {
          e.preventDefault();
          openQuickLookOn(targetEntry.name, true);
        }
        return;
      }
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        filterRef.current?.focus();
        filterRef.current?.select();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        store.selectAll();
        return;
      }
      if (e.key === "Backspace") {
        e.preventDefault();
        void store.goUp();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        store.moveFocus(1, e.shiftKey);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        store.moveFocus(-1, e.shiftKey);
        return;
      }
      if (e.key === "PageDown") {
        e.preventDefault();
        store.moveFocus(12, e.shiftKey);
        return;
      }
      if (e.key === "PageUp") {
        e.preventDefault();
        store.moveFocus(-12, e.shiftKey);
        return;
      }
      if (e.key === "Home") {
        e.preventDefault();
        store.jumpFocusEdge(false, e.shiftKey);
        return;
      }
      if (e.key === "End") {
        e.preventDefault();
        store.jumpFocusEdge(true, e.shiftKey);
        return;
      }
      if (e.key === "Enter") {
        const cur = store.getState();
        const focusedName = cur.selection.focusedName;
        if (!focusedName) return;
        const entry = store.getVisibleEntries().find((item) => item.name === focusedName);
        if (entry) {
          e.preventDefault();
          if (isDirEntry(entry)) {
            void store.navigateTo(joinDirAndName(cur.directory.href, entry.name));
          } else {
            openQuickLookOn(entry.name, false);
          }
        }
        return;
      }
      if (e.key === "Escape") {
        if (store.getState().filter) store.setFilter("");
        else store.clearSelection();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [store]);

  const visibleCount = store.getVisibleEntries().length;
  const selectedCount = state.selection.selectedNames.size;
  const zipHref = `${store.client.dirUrl(state.directory.href)}?zip`;

  return (
    <div className="wb-shell" data-testid="workbench-shell">
      {/* Tier 1: Navigation + Pill Location Bar + Filter + Search */}
      <header className="wb-tier1">
        <div className="wb-toolbar-group">
          <button
            type="button"
            className="wb-btn wb-btn-icon"
            data-testid="nav-up-btn"
            disabled={state.directory.href === "/"}
            title="Up (Backspace / Alt+Up)"
            onClick={() => void store.goUp()}
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            className="wb-btn wb-btn-icon"
            data-testid="nav-back-btn"
            title="Back"
            onClick={() => window.history.back()}
          >
            <ArrowLeft size={14} />
          </button>
        </div>

        <LocationBar store={store} editing={locationEditing} setEditing={setLocationEditing} />

        <div className="wb-filter-pill">
          <Filter size={12} color="var(--ink-muted)" style={{ flexShrink: 0 }} />
          <input
            ref={filterRef}
            className="wb-filter-input"
            data-testid="filter-input"
            aria-label="Filter entries"
            placeholder="Filter ( / )"
            value={state.filter}
            onChange={(e) => store.setFilter(e.target.value)}
          />
          {state.filter && (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => store.setFilter("")}
              style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer", color: "var(--ink-muted)", display: "inline-flex" }}
            >
              <X size={12} />
            </button>
          )}
        </div>

        <button
          type="button"
          className="wb-btn"
          data-testid="search-btn"
          disabled
          title={state.directory.allow_search ? "Recursive Search (available in Ticket 04)" : "Search disabled on server"}
        >
          <Search size={13} />
          <span>Search</span>
        </button>
      </header>

      {/* Tier 2: Action Bar */}
      <header className="wb-tier2">
        <div className="wb-toolbar-group">
          <button
            type="button"
            className="wb-btn"
            data-testid="toggle-sidebar-btn"
            data-active={state.sidebarOpen}
            title="Toggle Sidebar (Ctrl+B)"
            onClick={() => store.toggleSidebar()}
          >
            <PanelLeft size={13} />
            <span>Sidebar</span>
          </button>
          <div className="wb-divider-v" />
          <button type="button" className="wb-btn" disabled title="New Folder (Ticket 04)">
            <FolderPlus size={13} />
            <span>New Folder</span>
          </button>
          <button type="button" className="wb-btn" disabled title="Upload (Ticket 05)">
            <Upload size={13} />
            <span>Upload</span>
          </button>
          <button type="button" className="wb-btn" disabled title="Cut (Ticket 04)">
            <Scissors size={13} />
            <span>Cut</span>
          </button>
          <button type="button" className="wb-btn" disabled title="Copy (Ticket 04)">
            <Copy size={13} />
            <span>Copy</span>
          </button>
          <button type="button" className="wb-btn" disabled title="Delete (Ticket 04)">
            <Trash2 size={13} />
            <span>Delete</span>
          </button>
          {state.directory.allow_archive && (
            <a className="wb-btn" href={zipHref} data-testid="download-zip-btn" title="Download current directory as .zip">
              <Download size={13} />
              <span>Download .zip</span>
            </a>
          )}
        </div>

        <div className="wb-toolbar-group">
          <button
            type="button"
            className="wb-btn"
            data-testid="view-details-btn"
            data-active={state.viewMode === "details"}
            title="Details view (Alt+1)"
            onClick={() => store.setViewMode("details")}
          >
            <List size={13} />
            <span>Details</span>
          </button>
          <button
            type="button"
            className="wb-btn"
            data-testid="view-icons-btn"
            data-active={state.viewMode === "icons"}
            title="Icons view (Alt+2)"
            onClick={() => store.setViewMode("icons")}
          >
            <LayoutGrid size={13} />
            <span>Icons</span>
          </button>
          <button
            type="button"
            className="wb-btn wb-btn-icon"
            data-testid="theme-toggle-btn"
            title="Toggle Dark / Light theme"
            onClick={() => store.toggleTheme()}
          >
            {state.theme === "dark" ? <Sun size={13} /> : <Moon size={13} />}
          </button>
          <button
            type="button"
            className="wb-btn"
            data-testid="toggle-inspector-btn"
            data-active={state.inspectorOpen}
            title="Toggle Inspector (Alt+I / Ctrl+I)"
            onClick={() => store.toggleInspector()}
          >
            <PanelRight size={13} />
            <span>Inspector</span>
          </button>
        </div>
      </header>

      {/* Main Three-Zone Workbench */}
      <div className="wb-body">
        <Sidebar store={store} />
        <DirectoryPane store={store} scrollRef={scrollRef} onOpenEntry={openEntry} />
        <InspectorSlot
          store={store}
          engine={previewEngine}
          onOpenQuickLook={(name) => openQuickLookOn(name, false)}
          onOpenEdit={(entry) => openQuickLookOn(entry.name, true)}
        />
      </div>

      {quickLook.open && quickLook.activeName && (
        <QuickLookModal
          store={store}
          inspectorEngine={previewEngine}
          activeName={quickLook.activeName}
          editing={quickLook.editing}
          onChangeActiveName={(name) => setQuickLook((prev) => ({ ...prev, activeName: name }))}
          onSetEditing={(editing) => setQuickLook((prev) => ({ ...prev, editing }))}
          onDirtyChange={(dirty) => {
            editorDirtyRef.current = dirty;
          }}
          onClose={() => setQuickLook({ open: false, activeName: null, editing: false })}
        />
      )}

      {/* Status Strip */}
      <footer className="wb-status" data-testid="status-strip">
        <div className="tabular">
          {visibleCount} {visibleCount === 1 ? "item" : "items"}
          {selectedCount > 0 ? ` · ${selectedCount} selected` : ""}
          {state.directory.auth ? ` · auth: ${state.directory.user ?? "guest"}` : ""}
        </div>
        <div className="tabular">
          {state.loading ? "Loading…" : state.directory.uri_prefix !== "/" ? `prefix: ${state.directory.uri_prefix}` : ""}
        </div>
      </footer>
    </div>
  );
}
