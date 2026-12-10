import React, { useState } from "react";
import { ChevronDown, ChevronRight, Folder, Pin, X } from "lucide-react";
import { joinDirAndName } from "../api/dufsClient";
import { hasInternalDragType } from "../dnd/useEntryDragDrop";
import { startHorizontalResize } from "../lib/dragResize";
import { useWorkbenchState, type WorkbenchStore } from "../state/workbenchStore";

interface TreeBranchProps {
  store: WorkbenchStore;
  dirPath: string;
  label: string;
  depth: number;
  dragOverDir: string | null;
  setDragOverDir: (dir: string | null) => void;
  onDropOnDir?: (e: React.DragEvent, destDir: string) => void;
}

function TreeBranch({ store, dirPath, label, depth, dragOverDir, setDragOverDir, onDropOnDir }: TreeBranchProps) {
  const state = useWorkbenchState(store);
  const expanded = state.expandedTreePaths.has(dirPath);
  const loading = state.loadingTreePaths.has(dirPath);
  const children = state.treeChildren[dirPath];
  const isCurrent = state.directory.href === dirPath;

  return (
    <div>
      <div
        className="wb-tree-row"
        data-active={isCurrent}
        data-tree-dir={dirPath}
        data-drop-target={dragOverDir === dirPath ? "true" : undefined}
        style={{ paddingLeft: 6 + depth * 12 }}
        onClick={() => void store.navigateTo(dirPath)}
        onDragOver={(e) => {
          if (!onDropOnDir) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = hasInternalDragType(e.dataTransfer) ? (e.ctrlKey || e.altKey ? "copy" : "move") : "copy";
          if (dragOverDir !== dirPath) setDragOverDir(dirPath);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dragOverDir === dirPath) {
            setDragOverDir(null);
          }
        }}
        onDrop={(e) => {
          if (!onDropOnDir) return;
          e.preventDefault();
          e.stopPropagation();
          setDragOverDir(null);
          onDropOnDir(e, dirPath);
        }}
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
              dragOverDir={dragOverDir}
              setDragOverDir={setDragOverDir}
              onDropOnDir={onDropOnDir}
            />
          );
        })}
    </div>
  );
}

export function Sidebar({
  store,
  onDropOnDir,
}: {
  store: WorkbenchStore;
  onDropOnDir?: (e: React.DragEvent, destDir: string) => void;
}) {
  const state = useWorkbenchState(store);
  const [dragOverDir, setDragOverDir] = useState<string | null>(null);
  if (!state.sidebarOpen) return null;

  return (
    <>
      <aside className="wb-sidebar" data-testid="sidebar" style={{ width: state.sidebarWidth }}>
        <div>
          <div className="wb-section-title">Pinned Directories</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {state.pinnedDirs.map((pinPath) => {
              const label = pinPath === "/" ? "Root (/)" : pinPath.split("/").pop() || pinPath;
              const active = state.directory.href === pinPath;
              const pinTargetKey = `pin:${pinPath}`;
              return (
                <div
                  key={pinPath}
                  className="wb-pin-row"
                  data-active={active}
                  data-pin-dir={pinPath}
                  data-drop-target={dragOverDir === pinTargetKey ? "true" : undefined}
                  title={pinPath}
                  onClick={() => void store.navigateTo(pinPath)}
                  onDragOver={(e) => {
                    if (!onDropOnDir) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = hasInternalDragType(e.dataTransfer) ? (e.ctrlKey || e.altKey ? "copy" : "move") : "copy";
                    if (dragOverDir !== pinTargetKey) setDragOverDir(pinTargetKey);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dragOverDir === pinTargetKey) {
                      setDragOverDir(null);
                    }
                  }}
                  onDrop={(e) => {
                    if (!onDropOnDir) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setDragOverDir(null);
                    onDropOnDir(e, pinPath);
                  }}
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
            label="/"
            depth={0}
            dragOverDir={dragOverDir}
            setDragOverDir={setDragOverDir}
            onDropOnDir={onDropOnDir}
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
