import { ChevronDown, ChevronRight, Folder, Pin, X } from "lucide-react";
import { joinDirAndName } from "../api/dufsClient";
import { useWorkbenchState, type WorkbenchStore } from "../state/workbenchStore";

interface TreeBranchProps {
  store: WorkbenchStore;
  dirPath: string;
  label: string;
  depth: number;
}

function TreeBranch({ store, dirPath, label, depth }: TreeBranchProps) {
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
        style={{ paddingLeft: 6 + depth * 12 }}
        onClick={() => void store.navigateTo(dirPath)}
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
          return <TreeBranch key={childPath} store={store} dirPath={childPath} label={child.name} depth={depth + 1} />;
        })}
    </div>
  );
}

export function Sidebar({ store }: { store: WorkbenchStore }) {
  const state = useWorkbenchState(store);
  if (!state.sidebarOpen) return null;

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = state.sidebarWidth;
    const onMove = (ev: MouseEvent) => store.setSidebarWidth(startWidth + (ev.clientX - startX));
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <>
      <aside className="wb-sidebar" data-testid="sidebar" style={{ width: state.sidebarWidth }}>
        <div>
          <div className="wb-section-title">Pinned Directories</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {state.pinnedDirs.map((pinPath) => {
              const label = pinPath === "/" ? "Root (/)" : pinPath.split("/").pop() || pinPath;
              const active = state.directory.href === pinPath;
              return (
                <div
                  key={pinPath}
                  className="wb-pin-row"
                  data-active={active}
                  data-pin-dir={pinPath}
                  title={pinPath}
                  onClick={() => void store.navigateTo(pinPath)}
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
          <TreeBranch store={store} dirPath="/" label="/" depth={0} />
        </div>
      </aside>
      <div className="wb-resize-handle" onMouseDown={startResize} title="Resize Sidebar" />
    </>
  );
}
