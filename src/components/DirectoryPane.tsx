import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, FolderOpen } from "lucide-react";
import { isDirEntry, joinDirAndName, splitParentAndName, type Entry } from "../api/dufsClient";
import type { TokenCache } from "../dnd/tokenCache";
import {
  applyEntryDragStart,
  createFolderDropHandlers,
  getActiveLocalDragDir,
  hasInternalDragType,
  type DropIntentPreview,
} from "../dnd/entryDragDrop";
import { formatEntryKind, formatEntrySize, formatTimestamp, isImageFile } from "../lib/format";
import { startHorizontalDrag } from "../lib/dragResize";
import { computeVirtualGridRange, computeVirtualRowRange, useScrollContainerMetrics } from "../lib/useVirtualRows";
import { getRenameSelectionRange } from "../operations/fileOps";
import {
  DEFAULT_DETAILS_COL_WIDTHS,
  DETAILS_COL_BOUNDS,
  useWorkbenchState,
  type SortKey,
  type WorkbenchStore,
} from "../state/workbenchStore";
import { EntryIcon } from "./EntryIcon";

const DETAILS_ROW_HEIGHT = 32;
const DETAILS_HEADER_HEIGHT = 30;
const ICONS_TILE_HEIGHT = 146;
const ICONS_GAP = 12;
const ICONS_ROW_STRIDE = ICONS_TILE_HEIGHT + ICONS_GAP;
const ICONS_PADDING = 16;
const THUMB_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

type ResizableDetailsCol = "name" | "kind" | "size";

function resizeAdjacentCols(
  a: number,
  b: number,
  aBounds: readonly [number, number],
  bBounds: readonly [number, number],
  dx: number,
): [number, number] {
  const minDelta = Math.max(aBounds[0] - a, b - bBounds[1]);
  const maxDelta = Math.min(aBounds[1] - a, b - bBounds[0]);
  const delta = Math.max(minDelta, Math.min(maxDelta, dx));
  return [a + delta, b - delta];
}

function ColumnResizer({
  col,
  title,
  resizing,
  onMouseDown,
  onReset,
}: {
  col: ResizableDetailsCol;
  title: string;
  resizing: boolean;
  onMouseDown: (e: React.MouseEvent) => void;
  onReset: () => void;
}) {
  return (
    <div
      className="wb-col-resizer"
      data-testid={`col-resize-${col}`}
      data-resizing={resizing ? "true" : undefined}
      title={title}
      onMouseDown={onMouseDown}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onReset();
      }}
    />
  );
}

function LazyThumb({ entry, url }: { entry: Entry; url: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  const [failed, setFailed] = useState(false);

  const eligible = isImageFile(entry) && entry.size <= THUMB_MAX_BYTES;

  useEffect(() => {
    if (!eligible || visible || !hostRef.current) return;
    const observer = new IntersectionObserver(
      (items) => {
        if (items.some((i) => i.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px" },
    );
    observer.observe(hostRef.current);
    return () => observer.disconnect();
  }, [eligible, visible]);

  return (
    <div ref={hostRef} className="wb-icons-stage">
      {eligible && visible && !failed ? (
        <img
          src={url}
          alt={entry.name}
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : (
        <EntryIcon entry={entry} size={30} />
      )}
    </div>
  );
}

function InlineRenameInput({
  entry,
  onCommit,
  onCancel,
}: {
  entry: Entry;
  onCommit: (nextName: string) => Promise<void> | void;
  onCancel: () => void;
}) {
  const { name: baseName } = splitParentAndName(`/${entry.name}`);
  const [draft, setDraft] = useState(baseName);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submittedRef = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    const [start, end] = getRenameSelectionRange(baseName, isDirEntry(entry));
    input.setSelectionRange(start, end);
  }, [baseName, entry]);

  return (
    <input
      ref={inputRef}
      className="wb-inline-rename"
      data-testid="inline-rename-input"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onBlur={() => {
        if (!submittedRef.current) onCancel();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          submittedRef.current = true;
          onCancel();
        } else if (e.key === "Enter") {
          e.preventDefault();
          submittedRef.current = true;
          void onCommit(draft);
        }
      }}
    />
  );
}

interface DirectoryPaneProps {
  store: WorkbenchStore;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onOpenEntry?: (entry: Entry) => void;
  renamingEntryName?: string | null;
  onCommitRename?: (entry: Entry, nextName: string) => Promise<void> | void;
  onCancelRename?: () => void;
  onContextMenuEntry?: (e: React.MouseEvent, entry: Entry) => void;
  onContextMenuEmpty?: (e: React.MouseEvent) => void;
  onRevealEntry?: (entry: Entry) => void;
  tokenCache?: TokenCache | null;
  onDropOnDir?: (e: React.DragEvent, destDir: string, opts?: { isDirectoryPaneBackground?: boolean }) => void;
  dropIntent?: DropIntentPreview | null;
  onDropIntentChange?: (intent: DropIntentPreview | null) => void;
}

export function DirectoryPane({
  store,
  scrollRef,
  onOpenEntry,
  renamingEntryName,
  onCommitRename,
  onCancelRename,
  onContextMenuEntry,
  onContextMenuEmpty,
  onRevealEntry,
  tokenCache,
  onDropOnDir,
  dropIntent,
  onDropIntentChange,
}: DirectoryPaneProps) {
  const state = useWorkbenchState(store);
  const metrics = useScrollContainerMetrics(scrollRef);
  const visibleEntries = store.getVisibleEntries();
  const isSearchMode = state.searchResults !== null;
  const cutNames =
    state.clipboard?.mode === "cut" && state.clipboard.sourceDir === state.directory.href
      ? new Set(state.clipboard.entries.map((e) => e.name))
      : null;

  const [dragOverSubdir, setDragOverSubdir] = useState<string | null>(null);
  const [uploadDropzoneActive, setUploadDropzoneActive] = useState(false);
  const [resizingCol, setResizingCol] = useState<ResizableDetailsCol | null>(null);
  const nameColRef = useRef<HTMLDivElement | null>(null);

  const colsWidth = state.detailsColWidths;
  const detailsGridCols = `minmax(${colsWidth.nameMin}px, 1fr) ${colsWidth.kind}px ${colsWidth.size}px ${colsWidth.mtime}px`;
  const detailsMinWidth = colsWidth.nameMin + colsWidth.kind + colsWidth.size + colsWidth.mtime + 24;

  const startColumnResize = (col: ResizableDetailsCol, e: React.MouseEvent) => {
    e.stopPropagation();
    const startCols = store.getState().detailsColWidths;
    const startNameRendered = nameColRef.current?.getBoundingClientRect().width ?? startCols.nameMin;
    const containerInnerWidth = Math.max(200, (scrollRef.current?.clientWidth ?? 600) - 24);
    setResizingCol(col);

    startHorizontalDrag(
      e,
      (dx) => {
        if (col === "name") {
          if (dx >= 0) {
            const shrinkKind = Math.min(dx, Math.max(0, startCols.kind - DEFAULT_DETAILS_COL_WIDTHS.kind));
            const nextKind = startCols.kind - shrinkKind;
            const nextNameMin =
              dx > shrinkKind
                ? Math.max(DETAILS_COL_BOUNDS.nameMin[0], startNameRendered + dx)
                : startCols.nameMin;
            store.setDetailsColWidths({ ...startCols, nameMin: nextNameMin, kind: nextKind });
          } else {
            const targetName = startNameRendered + dx;
            const budget = Math.max(DETAILS_COL_BOUNDS.nameMin[0], containerInnerWidth - startCols.size - startCols.mtime);
            const flexCap = Math.max(DETAILS_COL_BOUNDS.nameMin[0], budget - startCols.kind);
            if (targetName >= flexCap) {
              store.setDetailsColWidths({
                ...startCols,
                nameMin: Math.max(DETAILS_COL_BOUNDS.nameMin[0], targetName),
              });
            } else {
              const clampedName = Math.max(DETAILS_COL_BOUNDS.nameMin[0], targetName);
              const growKind = flexCap - clampedName;
              const nextNameMin = Math.min(startCols.nameMin, DEFAULT_DETAILS_COL_WIDTHS.nameMin);
              store.setDetailsColWidths({
                ...startCols,
                nameMin: nextNameMin,
                kind: startCols.kind + growKind,
              });
            }
          }
        } else if (col === "kind") {
          const [kind, size] = resizeAdjacentCols(
            startCols.kind,
            startCols.size,
            DETAILS_COL_BOUNDS.kind,
            DETAILS_COL_BOUNDS.size,
            dx,
          );
          store.setDetailsColWidths({ ...startCols, kind, size });
        } else {
          const [size, mtime] = resizeAdjacentCols(
            startCols.size,
            startCols.mtime,
            DETAILS_COL_BOUNDS.size,
            DETAILS_COL_BOUNDS.mtime,
            dx,
          );
          store.setDetailsColWidths({ ...startCols, size, mtime });
        }
      },
      () => setResizingCol(null),
    );
  };

  const subdirDropProps = (entry: Entry) => {
    if (!isDirEntry(entry) || !onDropOnDir) return {};
    const destDir = joinDirAndName(state.directory.href, entry.name);
    return createFolderDropHandlers({
      destDir,
      currentDir: state.directory.href,
      allowUpload: entry.allow_upload,
      onHighlight: (active, intent) => {
        setUploadDropzoneActive(false);
        setDragOverSubdir(active ? entry.name : null);
        onDropIntentChange?.(intent);
      },
      onDropOnDir: (ev, dir) => onDropOnDir(ev, dir),
    });
  };

  const handleEntryDragStart = (e: React.DragEvent, entry: Entry) => {
    if (renamingEntryName === entry.name) {
      e.preventDefault();
      return;
    }
    let dragEntries: Entry[];
    if (state.selection.selectedNames.has(entry.name)) {
      dragEntries = visibleEntries.filter((item) => state.selection.selectedNames.has(item.name));
    } else {
      store.selectSingle(entry.name);
      dragEntries = [entry];
    }
    applyEntryDragStart(e, {
      client: store.client,
      dirHref: state.directory.href,
      entries: dragEntries,
      allowArchive: state.directory.allow_archive,
      tokenCache,
    });
  };

  const [marquee, setMarquee] = useState<{
    active: boolean;
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    baseSelection: Set<string>;
  } | null>(null);

  const handleOpen = (entry: Entry) => {
    if (isDirEntry(entry)) {
      const target = joinDirAndName(state.directory.href, entry.name);
      void store.navigateTo(target);
    } else {
      onOpenEntry?.(entry);
    }
  };

  const handleEntryClick = (e: React.MouseEvent, entry: Entry) => {
    if (e.button === 1) return; // allow middle-click native tab on <a>
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      store.toggleSelect(entry.name);
      return;
    }
    if (e.shiftKey) {
      e.preventDefault();
      store.selectRange(entry.name, false);
      return;
    }
    e.preventDefault();
    store.selectSingle(entry.name);
  };

  const handleAnchorClick = (e: React.MouseEvent) => {
    // Allow Ctrl+Click or Middle-click on an <a href> to open native browser tab
    if (e.button === 1 || e.ctrlKey || e.metaKey) {
      e.stopPropagation();
      return;
    }
    e.preventDefault();
  };

  const cols = Math.max(1, Math.floor((metrics.width - ICONS_PADDING * 2 + ICONS_GAP) / (164 + ICONS_GAP)));

  const startMarquee = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const targetEl = e.target as HTMLElement;
    if (targetEl.closest("[data-entry-name]") || targetEl.closest(".wb-details-header") || targetEl.closest("button")) {
      return;
    }
    const container = scrollRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const startX = e.clientX - rect.left + container.scrollLeft;
    const startY = e.clientY - rect.top + container.scrollTop;
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    const baseSelection = additive ? new Set(state.selection.selectedNames) : new Set<string>();
    if (!additive) {
      store.clearSelection();
    }
    setMarquee({ active: false, startX, startY, curX: startX, curY: startY, baseSelection });
  };

  useEffect(() => {
    if (!marquee) return;
    const container = scrollRef.current;
    if (!container) return;

    const onMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const curX = ev.clientX - rect.left + container.scrollLeft;
      const curY = ev.clientY - rect.top + container.scrollTop;
      const dx = Math.abs(curX - marquee.startX);
      const dy = Math.abs(curY - marquee.startY);
      const active = marquee.active || dx > 4 || dy > 4;

      if (active) {
        const boxLeft = Math.min(marquee.startX, curX);
        const boxRight = Math.max(marquee.startX, curX);
        const boxTop = Math.min(marquee.startY, curY);
        const boxBottom = Math.max(marquee.startY, curY);

        const hits: string[] = [];
        if (state.viewMode === "details") {
          for (let i = 0; i < visibleEntries.length; i++) {
            const rowTop = DETAILS_HEADER_HEIGHT + i * DETAILS_ROW_HEIGHT;
            const rowBottom = rowTop + DETAILS_ROW_HEIGHT;
            if (rowBottom >= boxTop && rowTop <= boxBottom) {
              hits.push(visibleEntries[i].name);
            }
          }
        } else {
          const tileWidth = (Math.max(200, container.clientWidth) - ICONS_PADDING * 2 - ICONS_GAP * (cols - 1)) / cols;
          for (let i = 0; i < visibleEntries.length; i++) {
            const row = Math.floor(i / cols);
            const col = i % cols;
            const tileLeft = ICONS_PADDING + col * (tileWidth + ICONS_GAP);
            const tileRight = tileLeft + tileWidth;
            const tileTop = ICONS_PADDING + row * ICONS_ROW_STRIDE;
            const tileBottom = tileTop + ICONS_TILE_HEIGHT;
            if (tileRight >= boxLeft && tileLeft <= boxRight && tileBottom >= boxTop && tileTop <= boxBottom) {
              hits.push(visibleEntries[i].name);
            }
          }
        }
        store.applyMarquee(hits, marquee.baseSelection);
      }

      setMarquee((prev) => (prev ? { ...prev, active, curX, curY } : null));
    };

    const onUp = () => {
      setMarquee(null);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [marquee, cols, scrollRef, state.viewMode, store, visibleEntries]);

  const rowWindow = computeVirtualRowRange({
    totalItems: visibleEntries.length,
    rowHeight: DETAILS_ROW_HEIGHT,
    scrollTop: Math.max(0, metrics.scrollTop - DETAILS_HEADER_HEIGHT),
    viewportHeight: metrics.height - DETAILS_HEADER_HEIGHT,
    overscan: 6,
  });

  const gridWindow = computeVirtualGridRange({
    totalItems: visibleEntries.length,
    columns: cols,
    rowStride: ICONS_ROW_STRIDE,
    paddingTop: ICONS_PADDING,
    scrollTop: metrics.scrollTop,
    viewportHeight: metrics.height,
    overscanRows: 2,
  });

  const renderSortIcon = (key: SortKey) => {
    if (state.sortKey !== key) return null;
    return state.sortAsc ? <ArrowUp size={11} /> : <ArrowDown size={11} />;
  };

  const emptyDirectoryEl = (
    <div
      data-testid="empty-directory"
      style={{ padding: "48px 16px", textAlign: "center", color: "var(--ink-secondary)" }}
    >
      {state.filter ? "No entries match your filter." : "This directory is empty."}
    </div>
  );

  return (
    <main className="wb-pane" data-testid="directory-pane">
      {state.errorBanner && (
        <div className="wb-banner wb-banner-error" role="alert" data-testid="error-banner">
          <span>{state.errorBanner}</span>
          <button
            type="button"
            className="wb-btn"
            style={{ height: 22 }}
            onClick={() => store.setErrorBanner(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {!state.directory.dir_exists && (
        <div className="wb-banner wb-banner-info" data-testid="dir-not-exists-banner">
          <span>
            This directory does not exist on disk yet.
            {state.directory.allow_upload
              ? " Drop or upload files here to create it automatically."
              : " Uploads are disabled."}
          </span>
        </div>
      )}

      {isSearchMode && (
        <div className="wb-banner wb-banner-info" data-testid="search-results-banner">
          <span>
            Recursive search for <strong className="mono">&ldquo;{state.searchQuery}&rdquo;</strong> under{" "}
            <span className="mono">{state.directory.href}</span> ({visibleEntries.length}{" "}
            {visibleEntries.length === 1 ? "match" : "matches"})
          </span>
          <button
            type="button"
            className="wb-btn"
            data-testid="clear-search-btn"
            style={{ height: 22 }}
            onClick={() => store.setSearchState(null, null)}
          >
            Clear search
          </button>
        </div>
      )}

      <div
        ref={scrollRef}
        className="wb-scroll-area"
        data-testid="directory-scroll"
        data-upload-dropzone={uploadDropzoneActive ? "true" : undefined}
        onMouseDown={startMarquee}
        onDragOver={(e) => {
          if (!onDropOnDir) return;
          e.preventDefault();
          const internal = hasInternalDragType(e.dataTransfer);
          const localDragDir = getActiveLocalDragDir();
          const isSameWindowSelfDrop = internal && localDragDir !== null && localDragDir === state.directory.href;
          const allowDrop = !isSameWindowSelfDrop && state.directory.allow_upload;
          const isCopy = e.ctrlKey || e.altKey;
          e.dataTransfer.dropEffect = allowDrop ? (internal ? (isCopy ? "copy" : "move") : "copy") : "none";
          if (allowDrop) {
            if (!uploadDropzoneActive) {
              setUploadDropzoneActive(true);
            }
            onDropIntentChange?.({
              kind: internal ? (isCopy ? "internal-copy" : "internal-move") : "external-upload",
              destDir: state.directory.href,
            });
          } else if (uploadDropzoneActive) {
            setUploadDropzoneActive(false);
            onDropIntentChange?.(null);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setUploadDropzoneActive(false);
            onDropIntentChange?.(null);
          }
        }}
        onDrop={(e) => {
          if (!onDropOnDir) return;
          e.preventDefault();
          setUploadDropzoneActive(false);
          setDragOverSubdir(null);
          onDropIntentChange?.(null);
          onDropOnDir(e, state.directory.href, { isDirectoryPaneBackground: true });
        }}
        onContextMenu={(e) => {
          const targetEl = e.target as HTMLElement;
          if (!targetEl.closest("[data-entry-name]")) {
            onContextMenuEmpty?.(e);
          }
        }}
      >
        {dropIntent && (
          <div className="wb-drop-intent-badge" data-testid="drop-intent-badge">
            {dropIntent.kind === "internal-move"
              ? `Move to ${dropIntent.destDir}`
              : dropIntent.kind === "internal-copy"
                ? `Copy to ${dropIntent.destDir}`
                : `Drop files or folders to upload to ${dropIntent.destDir}`}
          </div>
        )}
        {state.viewMode === "details" ? (
          <div
            className="wb-details-grid"
            style={{
              minWidth: detailsMinWidth,
              ["--wb-details-cols" as string]: detailsGridCols,
            }}
          >
            <div className="wb-details-header">
              <div ref={nameColRef} className="wb-details-col">
                <button type="button" className="wb-sort-btn" data-sort-col="name" onClick={() => store.setSort("name")}>
                  Name {renderSortIcon("name")}
                </button>
                <ColumnResizer
                  col="name"
                  title="Drag to resize Name / Kind columns (double-click to reset)"
                  resizing={resizingCol === "name"}
                  onMouseDown={(e) => startColumnResize("name", e)}
                  onReset={() => store.resetDetailsColWidths()}
                />
              </div>
              <div className="wb-details-col" style={{ padding: "0 8px" }}>
                <span>Kind</span>
                <ColumnResizer
                  col="kind"
                  title="Drag to resize Kind / Size columns (double-click to reset)"
                  resizing={resizingCol === "kind"}
                  onMouseDown={(e) => startColumnResize("kind", e)}
                  onReset={() => store.resetDetailsColWidths()}
                />
              </div>
              <div className="wb-details-col" style={{ justifyContent: "flex-end", padding: "0 8px" }}>
                <button type="button" className="wb-sort-btn" data-sort-col="size" onClick={() => store.setSort("size")}>
                  Size {renderSortIcon("size")}
                </button>
                <ColumnResizer
                  col="size"
                  title="Drag to resize Size / Modified columns (double-click to reset)"
                  resizing={resizingCol === "size"}
                  onMouseDown={(e) => startColumnResize("size", e)}
                  onReset={() => store.resetDetailsColWidths()}
                />
              </div>
              <div className="wb-details-col" style={{ justifyContent: "flex-end", paddingLeft: 8 }}>
                <button type="button" className="wb-sort-btn" data-sort-col="mtime" onClick={() => store.setSort("mtime")}>
                  Modified {renderSortIcon("mtime")}
                </button>
              </div>
            </div>

            {visibleEntries.length === 0 ? (
              emptyDirectoryEl
            ) : (
              <div style={{ position: "relative", height: rowWindow.totalHeight }}>
                {visibleEntries.slice(rowWindow.startIndex, rowWindow.endIndex).map((entry, idx) => {
                  const realIndex = rowWindow.startIndex + idx;
                  const isDir = isDirEntry(entry);
                  const entryUrl = store.client.entryUrl(state.directory.href, entry.name, isDir);
                  const selected = state.selection.selectedNames.has(entry.name);
                  const focused = state.selection.focusedName === entry.name;
                  const isCut = Boolean(cutNames?.has(entry.name));
                  const isRenaming = renamingEntryName === entry.name;

                  return (
                    <div
                      key={entry.name}
                      className="wb-entry-row"
                      data-entry-name={entry.name}
                      data-entry-dir={isDir ? "true" : "false"}
                      data-selected={selected}
                      data-focused={focused}
                      data-cut={isCut ? "true" : undefined}
                      data-drop-target={isDir && dragOverSubdir === entry.name ? "true" : undefined}
                      draggable={!isRenaming}
                      style={{ top: realIndex * DETAILS_ROW_HEIGHT, opacity: isCut ? 0.55 : undefined }}
                      onClick={(e) => handleEntryClick(e, entry)}
                      onDoubleClick={() => {
                        if (!isRenaming) handleOpen(entry);
                      }}
                      onContextMenu={(e) => onContextMenuEntry?.(e, entry)}
                      onDragStart={(e) => handleEntryDragStart(e, entry)}
                      {...subdirDropProps(entry)}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, paddingRight: 10 }}>
                        <EntryIcon entry={entry} size={15} />
                        {isRenaming && onCommitRename && onCancelRename ? (
                          <InlineRenameInput
                            entry={entry}
                            onCommit={(nextName) => onCommitRename(entry, nextName)}
                            onCancel={onCancelRename}
                          />
                        ) : (
                          <a
                            href={entryUrl}
                            className="wb-entry-link"
                            onClick={handleAnchorClick}
                            draggable={false}
                          >
                            {entry.name}
                          </a>
                        )}
                        {(entry.path_type === "SymlinkDir" || entry.path_type === "SymlinkFile") && (
                          <span className="wb-badge" style={{ color: "var(--accent-purple)" }}>
                            symlink
                          </span>
                        )}
                        {entry.readonly_descendant && (
                          <span className="wb-badge" style={{ color: "var(--accent-amber)" }}>
                            protected
                          </span>
                        )}
                        {isSearchMode && onRevealEntry && !isRenaming && (
                          <button
                            type="button"
                            className="wb-btn"
                            data-testid="reveal-entry-btn"
                            style={{ height: 20, padding: "0 6px", fontSize: 10.5, marginLeft: "auto", flexShrink: 0 }}
                            title="Reveal in Parent Directory"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRevealEntry(entry);
                            }}
                          >
                            <FolderOpen size={11} />
                            <span>Reveal</span>
                          </button>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--ink-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", padding: "0 8px" }}>
                        {formatEntryKind(entry)}
                      </div>
                      <div className="mono tabular" style={{ textAlign: "right", fontSize: 11.5, color: "var(--ink-secondary)", padding: "0 8px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {formatEntrySize(entry)}
                      </div>
                      <div className="mono tabular" style={{ textAlign: "right", fontSize: 11.5, color: "var(--ink-secondary)", paddingLeft: 8, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {formatTimestamp(entry.mtime)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : visibleEntries.length === 0 ? (
          emptyDirectoryEl
        ) : (
          <div style={{ padding: ICONS_PADDING }}>
            <div style={{ position: "relative", height: gridWindow.totalHeight }}>
              <div
                style={{
                  position: "absolute",
                  top: gridWindow.offsetTop,
                  left: 0,
                  right: 0,
                  display: "grid",
                  gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                  gap: ICONS_GAP,
                }}
              >
                {visibleEntries.slice(gridWindow.startIndex, gridWindow.endIndex).map((entry) => {
                  const isDir = isDirEntry(entry);
                  const entryUrl = store.client.entryUrl(state.directory.href, entry.name, isDir);
                  const thumbUrl = isDir ? "" : store.client.mediaUrl(state.directory.href, entry.name);
                  const selected = state.selection.selectedNames.has(entry.name);
                  const focused = state.selection.focusedName === entry.name;
                  const isCut = Boolean(cutNames?.has(entry.name));
                  const isRenaming = renamingEntryName === entry.name;
                  return (
                    <div
                      key={entry.name}
                      className="wb-icons-tile"
                      data-entry-name={entry.name}
                      data-entry-dir={isDir ? "true" : "false"}
                      data-selected={selected}
                      data-focused={focused}
                      data-cut={isCut ? "true" : undefined}
                      data-drop-target={isDir && dragOverSubdir === entry.name ? "true" : undefined}
                      draggable={!isRenaming}
                      style={{ opacity: isCut ? 0.55 : undefined }}
                      onClick={(e) => handleEntryClick(e, entry)}
                      onDoubleClick={() => {
                        if (!isRenaming) handleOpen(entry);
                      }}
                      onContextMenu={(e) => onContextMenuEntry?.(e, entry)}
                      onDragStart={(e) => handleEntryDragStart(e, entry)}
                      {...subdirDropProps(entry)}
                    >
                      <LazyThumb entry={entry} url={thumbUrl} />
                      {isRenaming && onCommitRename && onCancelRename ? (
                        <InlineRenameInput
                          entry={entry}
                          onCommit={(nextName) => onCommitRename(entry, nextName)}
                          onCancel={onCancelRename}
                        />
                      ) : (
                        <a
                          href={entryUrl}
                          className="wb-entry-link"
                          onClick={handleAnchorClick}
                          draggable={false}
                          style={{ fontSize: 12.5, fontWeight: 500 }}
                          title={entry.name}
                        >
                          {entry.name}
                        </a>
                      )}
                      <div className="mono tabular" style={{ fontSize: 11, color: "var(--ink-secondary)" }}>
                        {formatEntrySize(entry)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {marquee?.active && (
          <div
            className="wb-marquee"
            data-testid="marquee-box"
            style={{
              left: Math.min(marquee.startX, marquee.curX),
              top: Math.min(marquee.startY, marquee.curY),
              width: Math.abs(marquee.curX - marquee.startX),
              height: Math.abs(marquee.curY - marquee.startY),
            }}
          />
        )}
      </div>
    </main>
  );
}
