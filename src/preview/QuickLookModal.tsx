import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, X } from "lucide-react";
import {
  formatDufsErrorMessage,
  isDirEntry,
  joinDirAndName,
  type Entry,
} from "../api/dufsClient";
import { EntryIcon } from "../components/EntryIcon";
import { EditorSurface } from "../editor/EditorSurface";
import { useWorkbenchState, type WorkbenchStore } from "../state/workbenchStore";
import { getHighlightLanguage, isEditableCandidate } from "./fileClassify";
import { InspectorBody } from "./InspectorBody";
import { PreviewEngine } from "./PreviewEngine";

export interface QuickLookModalProps {
  store: WorkbenchStore;
  inspectorEngine: PreviewEngine;
  activeName: string;
  editing: boolean;
  onChangeActiveName: (name: string) => void;
  onSetEditing: (editing: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
  onClose: () => void;
}

export function QuickLookModal({
  store,
  inspectorEngine,
  activeName,
  editing,
  onChangeActiveName,
  onSetEditing,
  onDirtyChange,
  onClose,
}: QuickLookModalProps) {
  const quickLookEngine = useMemo(() => new PreviewEngine(store.client), [store]);
  const state = useWorkbenchState(store);
  const visibleEntries = store.getVisibleEntries();
  const isSubset = state.selection.selectedNames.size > 1;
  const stepEntries = isSubset
    ? visibleEntries.filter((e) => state.selection.selectedNames.has(e.name))
    : visibleEntries;

  const activeIndex = Math.max(
    0,
    stepEntries.findIndex((e) => e.name === activeName),
  );
  const entry: Entry | undefined = stepEntries[activeIndex] ?? visibleEntries.find((e) => e.name === activeName);

  const [editorText, setEditorText] = useState("");
  const [savedText, setSavedText] = useState("");
  const [loadedEditPath, setLoadedEditPath] = useState<string | null>(null);
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [pendingDiscardAction, setPendingDiscardAction] = useState<"exit-edit" | "close-modal" | null>(null);
  const [maximized, setMaximized] = useState(false);

  const entryPath = entry ? joinDirAndName(state.directory.href, entry.name) : "";
  const editorReady = editing && loadedEditPath === entryPath;
  const dirty = editorReady && editorText !== savedText;

  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  // Load full text when entering Editor mode
  useEffect(() => {
    if (!editing || !entry || isDirEntry(entry)) {
      setLoadedEditPath(null);
      return;
    }
    const ac = new AbortController();
    setLoadedEditPath(null);
    setEditorError(null);
    setPendingDiscardAction(null);
    void store.client
      .fetchFullText(entryPath, ac.signal)
      .then((text) => {
        if (ac.signal.aborted) return;
        setSavedText(text);
        setEditorText(text);
        setLoadedEditPath(entryPath);
      })
      .catch((err) => {
        if (ac.signal.aborted || (err as Error)?.name === "AbortError") return;
        setEditorError(formatDufsErrorMessage(err));
        setLoadedEditPath(entryPath);
      });
    return () => ac.abort();
  }, [editing, entry, entryPath, store.client]);

  // Browser tab close guard when editor has unsaved changes
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const requestExitEdit = () => {
    if (dirty) {
      setPendingDiscardAction("exit-edit");
      return;
    }
    setPendingDiscardAction(null);
    onSetEditing(false);
  };

  const requestCloseModal = () => {
    if (dirty) {
      setPendingDiscardAction("close-modal");
      return;
    }
    onClose();
  };

  const stepBy = (delta: number) => {
    if (stepEntries.length === 0) return;
    const nextIdx = (activeIndex + delta + stepEntries.length) % stepEntries.length;
    const nextEntry = stepEntries[nextIdx];
    onChangeActiveName(nextEntry.name);
    if (!isSubset) {
      store.selectSingle(nextEntry.name);
    }
  };

  const handleSave = async () => {
    if (!entry || editorSaving) return;
    setEditorSaving(true);
    setEditorError(null);
    try {
      await store.client.saveText(entryPath, editorText);
      const updated = await store.client.statEntry(entryPath, {
        allow_upload: state.directory.allow_upload,
        allow_delete: state.directory.allow_delete,
      });
      store.updateEntryMetadata(updated);
      inspectorEngine.invalidateHash(entryPath);
      quickLookEngine.invalidateHash(entryPath);
      setSavedText(editorText);
    } catch (err) {
      setEditorError(formatDufsErrorMessage(err));
    } finally {
      setEditorSaving(false);
    }
  };

  // Keyboard navigation while Quick Look is open (non-editing)
  useEffect(() => {
    if (editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        stepBy(1);
        return;
      }
      if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        stepBy(-1);
        return;
      }
      if (e.key.toLowerCase() === "e" && !e.ctrlKey && !e.metaKey && !e.altKey && entry) {
        if (isEditableCandidate(entry, false)) {
          e.preventDefault();
          e.stopPropagation();
          onSetEditing(true);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  if (!entry) return null;

  const readOnly = !isEditableCandidate(entry, false);

  return (
    <div
      className="wb-modal-backdrop"
      data-testid="quick-look-backdrop"
      data-maximized={maximized ? "true" : undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestCloseModal();
      }}
    >
      <div
        className="wb-ql-modal"
        data-testid="quick-look-modal"
        data-maximized={maximized ? "true" : undefined}
        role="dialog"
        aria-label={entry.name}
      >
        <div
          className="wb-ql-header"
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest("button")) return;
            setMaximized((m) => !m);
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <EntryIcon entry={entry} size={15} />
            <span style={{ fontWeight: 600, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {entry.name}
            </span>
            {stepEntries.length > 0 && (
              <span className="wb-badge tabular" data-testid="quick-look-position">
                {activeIndex + 1} of {stepEntries.length}
                {isSubset ? " selected" : ""}
              </span>
            )}
          </div>

          <div className="wb-toolbar-group">
            {!editing && stepEntries.length > 1 && (
              <>
                <button
                  type="button"
                  className="wb-btn wb-btn-icon"
                  data-testid="ql-prev-btn"
                  title="Previous (↑ / ←)"
                  onClick={() => stepBy(-1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  className="wb-btn wb-btn-icon"
                  data-testid="ql-next-btn"
                  title="Next (↓ / →)"
                  onClick={() => stepBy(1)}
                >
                  <ChevronRight size={14} />
                </button>
              </>
            )}
            <span style={{ fontSize: 11.5, color: "var(--ink-muted)", marginRight: 4 }}>
              {editing ? "Ctrl+S save · Esc exit" : "↑ ↓ step · E edit · Space close"}
            </span>
            <button
              type="button"
              className="wb-btn wb-btn-icon"
              data-testid="quick-look-maximize-btn"
              data-active={maximized ? "true" : undefined}
              aria-label={maximized ? "Restore size" : "Maximize"}
              aria-pressed={maximized}
              title={maximized ? "Restore size" : "Maximize"}
              onClick={() => setMaximized((m) => !m)}
            >
              {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            <button
              type="button"
              className="wb-btn wb-btn-icon"
              data-testid="quick-look-close-btn"
              title="Close"
              onClick={requestCloseModal}
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {pendingDiscardAction && (
          <div className="wb-banner wb-banner-error" data-testid="unsaved-confirm">
            <span>You have unsaved changes. Discard them?</span>
            <div className="wb-toolbar-group">
              <button
                type="button"
                className="wb-btn"
                data-testid="keep-editing-btn"
                onClick={() => {
                  setPendingDiscardAction(null);
                  requestAnimationFrame(() => {
                    document.querySelector<HTMLTextAreaElement>('[data-testid="editor-textarea"]')?.focus();
                  });
                }}
              >
                Keep Editing
              </button>
              <button
                type="button"
                className="wb-btn"
                data-testid="discard-changes-btn"
                style={{ color: "var(--accent-danger)" }}
                onClick={() => {
                  const action = pendingDiscardAction;
                  setPendingDiscardAction(null);
                  if (action === "close-modal") {
                    onClose();
                  } else {
                    onSetEditing(false);
                  }
                }}
              >
                Discard & Exit
              </button>
            </div>
          </div>
        )}

        {editorError && (
          <div className="wb-banner wb-banner-error" data-testid="editor-error-banner">
            <span>{editorError}</span>
            <button type="button" className="wb-btn" onClick={() => setEditorError(null)}>
              Dismiss
            </button>
          </div>
        )}

        {editing ? (
          !editorReady ? (
            <div className="wb-preview-empty">Loading file for editing…</div>
          ) : (
            <EditorSurface
              value={editorText}
              language={getHighlightLanguage(entry.name)}
              readOnly={readOnly}
              dirty={dirty}
              saving={editorSaving}
              onChange={setEditorText}
              onSave={() => void handleSave()}
              onClose={requestExitEdit}
            />
          )
        ) : (
          <InspectorBody
            store={store}
            engine={quickLookEngine}
            entry={entry}
            mode="quick-look"
            onOpenEdit={() => onSetEditing(true)}
          />
        )}
      </div>
    </div>
  );
}
