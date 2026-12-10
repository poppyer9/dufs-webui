import React, { useEffect, useRef, useState } from "react";
import { ChevronRight, Pin } from "lucide-react";
import { normalizeDirPath } from "../api/dufsClient";
import { hasInternalDragType } from "../dnd/useEntryDragDrop";
import { useWorkbenchState, type WorkbenchStore } from "../state/workbenchStore";

interface LocationBarProps {
  store: WorkbenchStore;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  onDropOnDir?: (e: React.DragEvent, destDir: string) => void;
}

export function resolveEnteredPath(currentDir: string, rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return currentDir;
  if (trimmed.startsWith("/")) return normalizeDirPath(trimmed);
  const base = currentDir === "/" ? "" : currentDir;
  return normalizeDirPath(`${base}/${trimmed}`);
}

export function LocationBar({ store, editing, setEditing, onDropOnDir }: LocationBarProps) {
  const state = useWorkbenchState(store);
  const [draft, setDraft] = useState(state.directory.href);
  const [dragOverDir, setDragOverDir] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editing) {
      setDraft(state.directory.href);
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing, state.directory.href]);

  if (editing) {
    return (
      <form
        style={{ flex: 1, minWidth: 140 }}
        onSubmit={(e) => {
          e.preventDefault();
          const target = resolveEnteredPath(state.directory.href, draft);
          setEditing(false);
          void store.navigateTo(target);
        }}
      >
        <input
          ref={inputRef}
          autoFocus
          aria-label="Location path"
          data-testid="location-input"
          className="wb-location-input mono"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setEditing(false);
            }
          }}
        />
      </form>
    );
  }

  const segments = state.directory.href === "/" ? [""] : state.directory.href.split("/");
  const isPinned = state.pinnedDirs.includes(state.directory.href);

  return (
    <div
      data-testid="location-bar"
      className="wb-location-pill"
      title="Click blank space or press Alt+L to enter path"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setEditing(true);
        }
      }}
    >
      {segments.map((seg, idx) => {
        const target = idx === 0 ? "/" : segments.slice(0, idx + 1).join("/");
        const label = idx === 0 ? "Root" : seg;
        const isCurrent = idx === segments.length - 1;
        return (
          <React.Fragment key={target}>
            {idx > 0 && <ChevronRight size={12} color="var(--ink-muted)" style={{ flexShrink: 0 }} />}
            <button
              type="button"
              className="wb-crumb"
              data-current={isCurrent}
              data-breadcrumb-dir={target}
              data-drop-target={dragOverDir === target ? "true" : undefined}
              onClick={() => void store.navigateTo(target)}
              onDragOver={(e) => {
                if (!onDropOnDir) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = hasInternalDragType(e.dataTransfer) ? (e.ctrlKey || e.altKey ? "copy" : "move") : "copy";
                if (dragOverDir !== target) setDragOverDir(target);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dragOverDir === target) {
                  setDragOverDir(null);
                }
              }}
              onDrop={(e) => {
                if (!onDropOnDir) return;
                e.preventDefault();
                e.stopPropagation();
                setDragOverDir(null);
                onDropOnDir(e, target);
              }}
            >
              {label}
            </button>
          </React.Fragment>
        );
      })}
      <button
        type="button"
        className="wb-btn-icon"
        data-testid="pin-dir-btn"
        aria-label={isPinned ? "Unpin directory" : "Pin directory"}
        title={isPinned ? "Unpin from Sidebar" : "Pin to Sidebar"}
        onClick={() => store.togglePin(state.directory.href)}
        style={{
          marginLeft: "auto",
          border: "none",
          background: "transparent",
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          color: isPinned ? "var(--accent-blue)" : "var(--ink-muted)",
          height: 22,
          padding: "0 6px",
          borderRadius: 999,
        }}
      >
        <Pin size={13} />
      </button>
    </div>
  );
}
