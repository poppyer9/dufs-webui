import React, { useState } from "react";
import { ChevronDown, ChevronRight, Folder, Pin, X } from "lucide-react";
import { joinDirAndName } from "../api/dufsClient";
import { createFolderDropHandlers, type DropIntentPreview } from "../dnd/entryDragDrop";
import { startHorizontalResize } from "../lib/dragResize";
import { resolveRootLabel } from "../lib/format";
import { useWorkbenchState, type WorkbenchStore } from "../state/workbenchStore";

type SidebarDropTarget = { kind: "pin" | "tree"; path: string } | null;

interface TreeBranchProps {
  store: WorkbenchStore;
  dirPath: string;
  label: string;
  depth: number;
  dragTarget: SidebarDropTarget;
  setDragTarget: (target: SidebarDropTarget) => void;
  onDropOnDir?: (e: React.DragEvent, destDir: string) => void;
  onDropIntentChange?: (intent: DropIntentPreview | null) => void;
  onContextMenuDir?: (e: React.MouseEvent, dirPath: string, options?: { fromTree?: boolean }) => void;
  revealedTreePath?: string | null;
}

function TreeBranch({
  store,
  dirPath,
  label,
  depth,
  dragTarget,
  setDragTarget,
  onDropOnDir,
  onDropIntentChange,
  onContextMenuDir,
  revealedTreePath,
}: TreeBranchProps) {
  const state = useWorkbenchState(store);
  const expanded = state.expandedTreePaths.has(dirPath);
  const loading = state.loadingTreePaths.has(dirPath);
  const children = state.treeChildren[dirPath];
  const isCurrent = state.directory.href === dirPath;

  const dropHandlers = createFolderDropHandlers({
    destDir: dirPath,
    onHighlight: (active, intent) => {
      setDragTarget(active ? { kind: "tree", path: dirPath } : null);
      onDropIntentChange?.(intent);
    },
    onDropOnDir,
  });

  const isDropActive = dragTarget?.kind === "tree" && dragTarget.path === dirPath;

  return (
    <div>
      <div
        className="wb-tree-row"
        data-active={isCurrent}
        data-revealed={revealedTreePath === dirPath && !isCurrent ? "true" : undefined}
        data-tree-dir={dirPath}
        data-drop-target={isDropActive ? "true" : undefined}
        style={{ paddingLeft: 6 + depth * 12 }}
        onClick={() => void store.navigateTo(dirPath)}
        onContextMenu={(e) => onContextMenuDir?.(e, dirPath, { fromTree: true })}
        {...dropHandlers}
      >
        <button
          type="button"
          aria-label={expanded ? `Collapse ${label}` : `Expand ${label}`}
          data-tree-toggle={dirPath}
          onClick={(e) => {
            e.stopPropagation();
            void store.toggleTreeExpand(dirPath);
          }}
          style={{
            border: "none",
            background: "transparent",
            padding: 0,
            width: 16,
            height: 16,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            color: "var(--ink-muted)",
            flexShrink: 0,
          }}
        >
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        <Folder size={14} color="var(--accent-folder)" style={{ flexShrink: 0 }} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
      </div>

      {expanded && loading && (
        <div style={{ paddingLeft: 26 + depth * 12, fontSize: 11, color: "var(--ink-muted)" }}>Loading…</div>
      )}

      {expanded &&
        children?.map((child) => {
          const childPath = joinDirAndName(dirPath, child.name);
          return (
            <TreeBranch
              key={childPath}
              store={store}
              dirPath={childPath}
              label={child.name}
              depth={depth + 1}
              dragTarget={dragTarget}
              setDragTarget={setDragTarget}
              onDropOnDir={onDropOnDir}
              onDropIntentChange={onDropIntentChange}
              onContextMenuDir={onContextMenuDir}
              revealedTreePath={revealedTreePath}
            />
          );
        })}
    </div>
  );
}

export function Sidebar({
  store,
  onDropOnDir,
  onDropIntentChange,
  onContextMenuDir,
  revealedTreePath,
}: {
  store: WorkbenchStore;
  onDropOnDir?: (e: React.DragEvent, destDir: string) => void;
  onDropIntentChange?: (intent: DropIntentPreview | null) => void;
  onContextMenuDir?: (e: React.MouseEvent, dirPath: string, options?: { fromTree?: boolean }) => void;
  revealedTreePath?: string | null;
}) {
  const state = useWorkbenchState(store);
  const [dragTarget, setDragTarget] = useState<SidebarDropTarget>(null);
  if (!state.sidebarOpen) return null;
  const rootLabel = resolveRootLabel(state.directory.uri_prefix);

  return (
    <>
      <aside className="wb-sidebar" data-testid="sidebar" style={{ width: state.sidebarWidth }}>
        <div>
          <div className="wb-section-title">Pinned Directories</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {state.pinnedDirs.map((pinPath) => {
              const label = pinPath === "/" ? rootLabel : pinPath.split("/").pop() || pinPath;
              const active = state.directory.href === pinPath;
              const isDropActive = dragTarget?.kind === "pin" && dragTarget.path === pinPath;
              const pinDropHandlers = createFolderDropHandlers({
                destDir: pinPath,
                onHighlight: (hovered, intent) => {
                  setDragTarget(hovered ? { kind: "pin", path: pinPath } : null);
                  onDropIntentChange?.(intent);
                },
                onDropOnDir,
              });
              return (
                <div
                  key={pinPath}
                  className="wb-pin-row"
                  data-active={active}
                  data-pin-dir={pinPath}
                  data-drop-target={isDropActive ? "true" : undefined}
                  title={pinPath}
                  onClick={() => void store.navigateTo(pinPath)}
                  onContextMenu={(e) => onContextMenuDir?.(e, pinPath)}
                  {...pinDropHandlers}
                >
                  <Pin size={12} style={{ flexShrink: 0 }} />
                  <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {label}
                  </span>
                  {pinPath !== "/" && (
                    <button
                      type="button"
                      aria-label={`Unpin ${label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        store.togglePin(pinPath);
                      }}
                      style={{
                        border: "none",
                        background: "transparent",
                        padding: 2,
                        cursor: "pointer",
                        color: "var(--ink-muted)",
                        display: "inline-flex",
                        alignItems: "center",
                      }}
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <div className="wb-section-title">Folders</div>
          <TreeBranch
            store={store}
            dirPath="/"
            label={rootLabel}
            depth={0}
            dragTarget={dragTarget}
            setDragTarget={setDragTarget}
            onDropOnDir={onDropOnDir}
            onDropIntentChange={onDropIntentChange}
            onContextMenuDir={onContextMenuDir}
            revealedTreePath={revealedTreePath}
          />
        </div>
      </aside>
      <div
        className="wb-resize-handle"
        onMouseDown={(e) => startHorizontalResize(e, state.sidebarWidth, 1, (w) => store.setSidebarWidth(w))}
        title="Resize Sidebar"
      />
    </>
  );
}
