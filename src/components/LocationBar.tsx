import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Folder, Pin } from "lucide-react";
import {
  formatDufsErrorMessage,
  getParentDirHref,
  joinDirAndName,
  normalizeDirPath,
  type Entry,
} from "../api/dufsClient";
import { createFolderDropHandlers, type DropIntentPreview } from "../dnd/entryDragDrop";
import { useModalKeys } from "../operations/useModalKeys";
import { sortAndFilterEntries, useWorkbenchState, type WorkbenchStore } from "../state/workbenchStore";

interface LocationBarProps {
  store: WorkbenchStore;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  onDropOnDir?: (e: React.DragEvent, destDir: string) => void;
  onDropIntentChange?: (intent: DropIntentPreview | null) => void;
  onContextMenuDir?: (e: React.MouseEvent, dirPath: string) => void;
}

interface SiblingMenuState {
  targetDir: string;
  parentDir: string;
  currentName: string;
  left: number;
  top: number;
  loading: boolean;
  error: string | null;
  siblings: Entry[];
}

export function resolveEnteredPath(currentDir: string, rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return currentDir;
  if (trimmed.startsWith("/")) return normalizeDirPath(trimmed);
  const base = currentDir === "/" ? "" : currentDir;
  return normalizeDirPath(`${base}/${trimmed}`);
}

interface BreadcrumbSiblingMenuProps {
  menu: SiblingMenuState;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onSelectSibling: (siblingPath: string) => void;
  onClose: () => void;
}

function BreadcrumbSiblingMenu({ menu, anchorRef, onSelectSibling, onClose }: BreadcrumbSiblingMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useModalKeys({ onEscape: onClose });

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    };
    window.addEventListener("mousedown", onPointerDown, true);
    return () => window.removeEventListener("mousedown", onPointerDown, true);
  }, [anchorRef, onClose]);

  return (
    <div
      ref={menuRef}
      className="wb-ctx-menu wb-sibling-menu"
      data-testid="breadcrumb-sibling-menu"
      role="menu"
      style={{ left: menu.left, top: menu.top }}
    >
      {menu.loading && <div className="wb-sibling-status">Loading…</div>}
      {!menu.loading && menu.error && (
        <div className="wb-sibling-status" data-error="true">
          {menu.error}
        </div>
      )}
      {!menu.loading && !menu.error && menu.siblings.length === 0 && (
        <div className="wb-sibling-status">No folders</div>
      )}
      {!menu.loading &&
        !menu.error &&
        menu.siblings.map((entry) => {
          const siblingPath = joinDirAndName(menu.parentDir, entry.name);
          const isCurrentSibling = entry.name === menu.currentName;
          return (
            <button
              key={siblingPath}
              type="button"
              role="menuitem"
              className="wb-ctx-item wb-sibling-item"
              data-sibling-dir={siblingPath}
              data-current={isCurrentSibling ? "true" : undefined}
              onClick={() => {
                onClose();
                onSelectSibling(siblingPath);
              }}
            >
              <span className="wb-sibling-row">
                <Folder size={13} color="var(--accent-folder)" style={{ flexShrink: 0 }} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {entry.name}
                </span>
              </span>
            </button>
          );
        })}
    </div>
  );
}

export function LocationBar({ store, editing, setEditing, onDropOnDir, onDropIntentChange, onContextMenuDir }: LocationBarProps) {
  const state = useWorkbenchState(store);
  const [draft, setDraft] = useState(state.directory.href);
  const [dragOverDir, setDragOverDir] = useState<string | null>(null);
  const [siblingMenu, setSiblingMenu] = useState<SiblingMenuState | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const siblingSeqRef = useRef(0);

  const closeSiblingMenu = useCallback(() => {
    siblingSeqRef.current += 1;
    anchorRef.current = null;
    setSiblingMenu(null);
  }, []);

  useEffect(() => {
    closeSiblingMenu();
  }, [closeSiblingMenu, state.directory.href]);

  useEffect(() => {
    if (editing) {
      closeSiblingMenu();
      setDraft(state.directory.href);
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [closeSiblingMenu, editing, state.directory.href]);

  const toggleSiblingMenu = useCallback(
    async (targetDir: string, currentName: string, anchorEl: HTMLButtonElement) => {
      if (siblingMenu?.targetDir === targetDir) {
        closeSiblingMenu();
        return;
      }

      const parentDir = getParentDirHref(targetDir);
      const rect = anchorEl.getBoundingClientRect();
      const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
      const vh = typeof window !== "undefined" ? window.innerHeight : 900;
      const left = Math.max(8, Math.min(rect.left, vw - 228));
      const top = Math.max(8, Math.min(rect.bottom + 4, vh - 310));
      anchorRef.current = anchorEl;

      const cached = store.getState().treeChildren[parentDir];
      if (cached) {
        const siblings = sortAndFilterEntries(cached, "name", true, "");
        setSiblingMenu({
          targetDir,
          parentDir,
          currentName,
          left,
          top,
          loading: false,
          error: null,
          siblings,
        });
        return;
      }

      const seq = ++siblingSeqRef.current;
      setSiblingMenu({
        targetDir,
        parentDir,
        currentName,
        left,
        top,
        loading: true,
        error: null,
        siblings: [],
      });

      try {
        const subDirs = await store.listSubdirectories(parentDir);
        if (seq !== siblingSeqRef.current) return;
        const siblings = sortAndFilterEntries(subDirs, "name", true, "");
        setSiblingMenu({
          targetDir,
          parentDir,
          currentName,
          left,
          top,
          loading: false,
          error: null,
          siblings,
        });
      } catch (err) {
        if (seq !== siblingSeqRef.current) return;
        setSiblingMenu({
          targetDir,
          parentDir,
          currentName,
          left,
          top,
          loading: false,
          error: formatDufsErrorMessage(err),
          siblings: [],
        });
      }
    },
    [closeSiblingMenu, siblingMenu?.targetDir, store],
  );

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
        const dropHandlers = createFolderDropHandlers({
          destDir: target,
          currentDir: state.directory.href,
          onHighlight: (active, intent) => {
            setDragOverDir(active ? target : null);
            onDropIntentChange?.(intent);
          },
          onDropOnDir,
        });
        const crumbButton = (
          <button
            type="button"
            className="wb-crumb"
            data-current={isCurrent}
            data-breadcrumb-dir={target}
            data-drop-target={dragOverDir === target ? "true" : undefined}
            onClick={() => void store.navigateTo(target)}
            onContextMenu={(e) => onContextMenuDir?.(e, target)}
            {...dropHandlers}
          >
            {label}
          </button>
        );
        return (
          <React.Fragment key={target}>
            {idx > 0 && (
              <span className="wb-crumb-sep" aria-hidden="true">
                /
              </span>
            )}
            {idx === 0 ? (
              crumbButton
            ) : (
              <span className="wb-crumb-group">
                {crumbButton}
                <button
                  type="button"
                  className="wb-crumb-sibling-btn"
                  aria-label={`Browse siblings of ${label}`}
                  aria-expanded={siblingMenu?.targetDir === target}
                  data-breadcrumb-siblings={target}
                  data-open={siblingMenu?.targetDir === target ? "true" : undefined}
                  title={`Switch sibling of ${label}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void toggleSiblingMenu(target, label, e.currentTarget);
                  }}
                >
                  <ChevronDown size={11} />
                </button>
              </span>
            )}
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

      {siblingMenu && (
        <BreadcrumbSiblingMenu
          menu={siblingMenu}
          anchorRef={anchorRef}
          onSelectSibling={(siblingPath) => void store.navigateTo(siblingPath)}
          onClose={closeSiblingMenu}
        />
      )}
    </div>
  );
}
