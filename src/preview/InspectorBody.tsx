import { useEffect, useState } from "react";
import { Download, Edit3, Eye, FileCode, Hash, Maximize2, ShieldAlert } from "lucide-react";
import {
  DufsApiError,
  formatDufsErrorMessage,
  isDirEntry,
  isSymlinkEntry,
  joinDirAndName,
  type Entry,
} from "../api/dufsClient";
import { EntryIcon } from "../components/EntryIcon";
import {
  formatAccessLabel,
  formatBytes,
  formatEntryKind,
  formatEntrySize,
  formatTimestamp,
  getExtension,
} from "../lib/format";
import { useWorkbenchState, type WorkbenchStore } from "../state/workbenchStore";
import {
  classifyEntryPreview,
  formatPrettyJson,
  getHighlightLanguage,
  isEditableCandidate,
  isStructuredCategory,
  isTextSliceCategory,
} from "./fileClassify";
import { IMAGE_EAGER_MAX_BYTES, PreviewEngine, SLICE_BYTES, type LoadedSlice } from "./PreviewEngine";
import { CodeSliceView, CsvTableView, JsonlTableView, MarkdownPreview } from "./StructuredViews";

export type InspectorBodyMode = "inspector" | "idle-readme" | "quick-look";

export interface InspectorBodyProps {
  store: WorkbenchStore;
  engine: PreviewEngine;
  entry: Entry;
  mode?: InspectorBodyMode;
  markdownTestId?: string;
  extraToolbarActions?: React.ReactNode;
  onOpenQuickLook?: () => void;
  onOpenEdit?: (entry: Entry) => void;
}

export function InspectorBody({
  store,
  engine,
  entry,
  mode = "inspector",
  markdownTestId = "markdown-preview",
  extraToolbarActions,
  onOpenQuickLook,
  onOpenEdit,
}: InspectorBodyProps) {
  const inQuickLook = mode === "quick-look";
  const showHeader = mode === "inspector";
  const showMeta = mode === "inspector";
  const state = useWorkbenchState(store);
  const isDir = isDirEntry(entry);
  const entryPath = joinDirAndName(state.directory.href, entry.name);
  const mediaUrl = isDir ? "" : store.client.mediaUrl(state.directory.href, entry.name);
  const downloadUrl = store.client.downloadUrl(state.directory.href, entry.name, isDir);
  const category = classifyEntryPreview(entry);
  const language = getHighlightLanguage(entry.name);

  const isLogFile = getExtension(entry.name) === "log";
  const [sliceMode, setSliceMode] = useState<"head" | "tail">(() =>
    isLogFile && engine.stickyLogTail ? "tail" : "head",
  );
  const [formatted, setFormatted] = useState(true);
  const [sliceState, setSliceState] = useState<{ path: string; data: LoadedSlice } | null>(null);
  const [sliceLoading, setSliceLoading] = useState(false);
  const [sliceError, setSliceError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const [imageDimensions, setImageDimensions] = useState<{ w: number; h: number } | null>(null);
  const [forceLoadLargeImage, setForceLoadLargeImage] = useState(false);

  const [hashDigest, setHashDigest] = useState<string | null>(null);
  const [hashLoading, setHashLoading] = useState(false);
  const [hashError, setHashError] = useState<string | null>(null);

  const slice = sliceState && sliceState.path === entryPath ? sliceState.data : null;

  // Reset per-entry transient state when entry changes (preserving sticky tail for .log files)
  useEffect(() => {
    setSliceMode(isLogFile && engine.stickyLogTail ? "tail" : "head");
    setFormatted(true);
    setSliceState(null);
    setSliceError(null);
    setImageDimensions(null);
    setForceLoadLargeImage(false);
    setHashDigest(null);
    setHashError(null);
  }, [entryPath, entry.mtime, entry.size, isLogFile, engine]);

  const shouldLoadSlice = isTextSliceCategory(category) || category === "unknown";

  useEffect(() => {
    if (!shouldLoadSlice) {
      engine.abortActive();
      setSliceState(null);
      setSliceLoading(false);
      return;
    }

    let cancelled = false;
    const spinnerTimer = setTimeout(() => {
      if (!cancelled) setSliceLoading(true);
    }, 150);

    setSliceError(null);
    void engine
      .loadInitialSlice(entryPath, entry, sliceMode)
      .then((loaded) => {
        if (cancelled) return;
        clearTimeout(spinnerTimer);
        setSliceLoading(false);
        setSliceState({ path: entryPath, data: loaded });
      })
      .catch((err) => {
        if (cancelled || (err as Error)?.name === "AbortError") return;
        clearTimeout(spinnerTimer);
        setSliceLoading(false);
        setSliceError(formatDufsErrorMessage(err));
      });

    return () => {
      cancelled = true;
      clearTimeout(spinnerTimer);
      engine.abortActive();
    };
  }, [engine, entryPath, entry.size, entry.mtime, sliceMode, shouldLoadSlice]);

  const handleLoadMore = async () => {
    if (!slice || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await engine.loadMore(entryPath, entry, slice);
      setSliceState({ path: entryPath, data: next });
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        setSliceError(formatDufsErrorMessage(err));
      }
    } finally {
      setLoadingMore(false);
    }
  };

  const handleComputeHash = async () => {
    if (hashLoading) return;
    setHashLoading(true);
    setHashError(null);
    try {
      const digest = await engine.computeHash(entryPath, entry);
      setHashDigest(digest);
    } catch (err) {
      if (err instanceof DufsApiError && (err.code === "hash-disabled" || err.status === 403)) {
        setHashError("SHA-256 hash computation is disabled on this server.");
      } else {
        setHashError(formatDufsErrorMessage(err));
      }
    } finally {
      setHashLoading(false);
    }
  };

  const isTextResult = Boolean(slice && !slice.isBinary);
  const canSliceHeadTail = shouldLoadSlice && entry.size > SLICE_BYTES && (category !== "unknown" || isTextResult);
  const showFormattedToggle = isStructuredCategory(category) && !slice?.isBinary;
  const canEdit = isEditableCandidate(entry, category === "unknown" && isTextResult);

  const renderPreviewStage = () => {
    if (category === "directory") {
      return (
        <div className="wb-preview-empty" data-testid="dir-preview-hint">
          <EntryIcon entry={entry} size={32} />
          <div style={{ fontWeight: 500, color: "var(--ink-primary)" }}>
            Folder ({formatEntrySize(entry)})
          </div>
          <div>Double-click or press Enter to open this directory.</div>
        </div>
      );
    }

    if (category === "image") {
      const tooLarge = entry.size > IMAGE_EAGER_MAX_BYTES && !forceLoadLargeImage;
      if (tooLarge) {
        return (
          <div className="wb-preview-empty" data-testid="large-image-guard">
            <EntryIcon entry={entry} size={28} />
            <div>Image is {formatBytes(entry.size)} (&gt; 10 MB threshold)</div>
            <button
              type="button"
              className="wb-btn"
              data-testid="load-large-image-btn"
              onClick={() => setForceLoadLargeImage(true)}
            >
              Load Image Preview ({formatBytes(entry.size)})
            </button>
          </div>
        );
      }
      return (
        <div className="wb-media-stage" data-testid="image-preview">
          <img
            src={mediaUrl}
            alt={entry.name}
            onLoad={(e) =>
              setImageDimensions({
                w: e.currentTarget.naturalWidth,
                h: e.currentTarget.naturalHeight,
              })
            }
          />
        </div>
      );
    }

    if (category === "video") {
      return (
        <div className="wb-media-stage" data-testid="video-preview">
          <video controls preload="metadata" src={mediaUrl} />
        </div>
      );
    }

    if (category === "audio") {
      return (
        <div className="wb-media-stage" data-testid="audio-preview" style={{ padding: 16 }}>
          <audio controls preload="metadata" src={mediaUrl} style={{ width: "100%" }} />
        </div>
      );
    }

    if (category === "pdf") {
      return <iframe className="wb-pdf-frame" src={mediaUrl} title={entry.name} data-testid="pdf-preview" />;
    }

    if (category === "binary" || (slice && slice.isBinary)) {
      return (
        <div className="wb-preview-empty" data-testid="binary-preview">
          <FileCode size={28} color="var(--ink-muted)" />
          <div style={{ fontWeight: 500, color: "var(--ink-primary)" }}>Binary file</div>
          <div>
            {formatBytes(entry.size)} · {inQuickLook ? "Use Download above to save this file." : "Use Download or Compute SHA-256 above."}
          </div>
        </div>
      );
    }

    if (sliceError) {
      return (
        <div className="wb-preview-empty" style={{ color: "var(--accent-danger)" }}>
          {sliceError}
        </div>
      );
    }

    if (!slice) {
      return (
        <div className="wb-preview-empty" data-testid="slice-loading">
          {sliceLoading ? "Loading slice…" : ""}
        </div>
      );
    }

    const isPartial = slice.totalSize > slice.end - slice.start + 1;
    const sliceBanner = isPartial && (
      <div className="wb-slice-banner tabular" data-testid="slice-banner">
        <span>
          Showing bytes {slice.start.toLocaleString()}–{slice.end.toLocaleString()} of{" "}
          {formatBytes(slice.totalSize)} ({slice.mode})
        </span>
        {(slice.partialEnd || (slice.mode === "tail" && slice.partialStart)) && (
          <button
            type="button"
            className="wb-btn"
            style={{ height: 21, fontSize: 11 }}
            data-testid="slice-load-more-btn"
            disabled={loadingMore}
            onClick={() => void handleLoadMore()}
          >
            {loadingMore
              ? "Loading…"
              : slice.mode === "tail"
                ? "Load Earlier 64 KB"
                : "Load Next 64 KB"}
          </button>
        )}
      </div>
    );

    if (slice.text.length === 0) {
      return (
        <div className="wb-preview-empty" data-testid="empty-file-preview">
          Empty file (0 B)
        </div>
      );
    }

    if (!formatted || category === "code" || category === "unknown") {
      return (
        <>
          {sliceBanner}
          <CodeSliceView text={slice.text} language={formatted ? language : undefined} />
        </>
      );
    }

    if (category === "markdown") {
      return (
        <>
          {sliceBanner}
          <div style={{ padding: 12 }}>
            <MarkdownPreview markdown={slice.text} testId={markdownTestId} />
          </div>
        </>
      );
    }

    if (category === "json") {
      const pretty = formatPrettyJson(slice.text);
      return (
        <>
          {sliceBanner}
          <CodeSliceView text={pretty.formatted} language="json" />
        </>
      );
    }

    if (category === "jsonl") {
      return (
        <>
          {sliceBanner}
          <JsonlTableView
            text={slice.text}
            partialStart={slice.partialStart}
            partialEnd={slice.partialEnd}
          />
        </>
      );
    }

    if (category === "csv") {
      const delim = entry.name.toLowerCase().endsWith(".tsv") ? "\t" : ",";
      return (
        <>
          {sliceBanner}
          <CsvTableView text={slice.text} delimiter={delim} />
        </>
      );
    }

    return <CodeSliceView text={slice.text} language={language} />;
  };

  const showQuickLookBtn = !inQuickLook && Boolean(onOpenQuickLook);
  const showEditBtn = Boolean(onOpenEdit && canEdit);
  const showDownloadBtn = !isDir || state.directory.allow_archive;
  const hasActionButtons = showQuickLookBtn || showEditBtn || showDownloadBtn || Boolean(extraToolbarActions);
  const hasToolbar = hasActionButtons || canSliceHeadTail || showFormattedToggle;

  return (
    <div className={inQuickLook ? "wb-ql-body-wrap" : "wb-inspector-body-wrap"}>
      {showHeader && (
        <div className="wb-inspector-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <EntryIcon entry={entry} size={15} />
            <div className="wb-inspector-title" title={entry.name}>
              {entry.name}
            </div>
          </div>
        </div>
      )}

      {/* Metadata Table (hidden in Quick Look and when parent renders directory-level stats) */}
      {showMeta && (
        <div className="wb-meta-grid" data-testid="inspector-meta">
          <div className="wb-meta-key">Kind</div>
          <div className="wb-meta-val">{formatEntryKind(entry)}</div>

          <div className="wb-meta-key">Size</div>
          <div className="wb-meta-val mono tabular">{formatEntrySize(entry)}</div>

          <div className="wb-meta-key">Modified</div>
          <div className="wb-meta-val mono tabular">{formatTimestamp(entry.mtime)}</div>

          <div className="wb-meta-key">Permissions</div>
          <div className="wb-meta-val" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span>{formatAccessLabel(entry)}</span>
            {(entry.readonly_descendant || !entry.allow_upload || !entry.allow_delete) && (
              <span className="wb-badge" style={{ color: "var(--accent-amber)", gap: 3 }}>
                <ShieldAlert size={10} />
                {entry.readonly_descendant ? "readonly_descendant" : "protected"}
              </span>
            )}
          </div>

          {isSymlinkEntry(entry) && (
            <>
              <div className="wb-meta-key">Link type</div>
              <div className="wb-meta-val" style={{ color: "var(--accent-purple)" }}>
                {entry.path_type}
              </div>
            </>
          )}

          {imageDimensions && (
            <>
              <div className="wb-meta-key">Dimensions</div>
              <div className="wb-meta-val mono tabular">
                {imageDimensions.w} × {imageDimensions.h} px
              </div>
            </>
          )}

          {!isDir && (
            <>
              <div className="wb-meta-key">SHA-256</div>
              <div className="wb-meta-val">
                {hashDigest ? (
                  <code className="mono" data-testid="hash-digest" style={{ fontSize: 11, wordBreak: "break-all" }}>
                    {hashDigest}
                  </code>
                ) : hashError ? (
                  <span style={{ color: "var(--ink-secondary)" }} data-testid="hash-error">
                    {hashError}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="wb-btn"
                    style={{ height: 22, fontSize: 11 }}
                    data-testid="compute-hash-btn"
                    disabled={hashLoading}
                    onClick={() => void handleComputeHash()}
                  >
                    <Hash size={11} />
                    {hashLoading ? "Computing…" : "Compute SHA-256"}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Mini-Toolbar between stats and preview */}
      {hasToolbar && (
        <div className="wb-inspector-toolbar" data-testid="inspector-toolbar">
          {hasActionButtons && (
            <div className="wb-inspector-toolbar-actions">
              {showQuickLookBtn && onOpenQuickLook && (
                <button
                  type="button"
                  className="wb-btn"
                  data-active="true"
                  data-testid="inspector-quick-look-btn"
                  onClick={onOpenQuickLook}
                  title="Quick Look (Space)"
                  aria-label="Quick Look (Space)"
                >
                  <Maximize2 size={12} />
                  <span className="wb-btn-label">Quick Look</span>
                </button>
              )}

              {showEditBtn && onOpenEdit && (
                <button
                  type="button"
                  className="wb-btn"
                  data-testid="inspector-edit-btn"
                  onClick={() => onOpenEdit(entry)}
                  title="Edit file (E)"
                  aria-label="Edit file (E)"
                >
                  <Edit3 size={12} />
                  <span className="wb-btn-label">Edit</span>
                </button>
              )}

              {showDownloadBtn && (
                <a
                  className="wb-btn"
                  data-testid="inspector-download-btn"
                  href={downloadUrl}
                  download={isDir ? `${entry.name}.zip` : entry.name}
                  title={isDir ? "Download .zip" : `Download (${formatBytes(entry.size)})`}
                  aria-label={isDir ? "Download .zip" : `Download (${formatBytes(entry.size)})`}
                >
                  <Download size={12} />
                  <span className="wb-btn-label">
                    {isDir ? "Download .zip" : `Download (${formatBytes(entry.size)})`}
                  </span>
                </a>
              )}

              {extraToolbarActions}
            </div>
          )}

          {(canSliceHeadTail || showFormattedToggle) && (
            <div className="wb-inspector-toolbar-modes">
              {canSliceHeadTail && (
                <div className="wb-toolbar-group">
                  <button
                    type="button"
                    className="wb-btn"
                    style={{ height: 22, fontSize: 11 }}
                    data-testid="slice-head-btn"
                    data-active={sliceMode === "head"}
                    title="Head 64 KB"
                    onClick={() => {
                      if (isLogFile) engine.stickyLogTail = false;
                      setSliceMode("head");
                    }}
                  >
                    Head<span className="wb-btn-label"> 64 KB</span>
                  </button>
                  <button
                    type="button"
                    className="wb-btn"
                    style={{ height: 22, fontSize: 11 }}
                    data-testid="slice-tail-btn"
                    data-active={sliceMode === "tail"}
                    title="Tail 64 KB"
                    onClick={() => {
                      if (isLogFile) engine.stickyLogTail = true;
                      setSliceMode("tail");
                    }}
                  >
                    Tail<span className="wb-btn-label"> 64 KB</span>
                  </button>
                </div>
              )}
              {showFormattedToggle && (
                <div className="wb-toolbar-group">
                  <button
                    type="button"
                    className="wb-btn"
                    style={{ height: 22, fontSize: 11 }}
                    data-testid="mode-formatted-btn"
                    data-active={formatted}
                    title="Formatted preview"
                    onClick={() => setFormatted(true)}
                  >
                    <Eye size={11} />
                    <span>
                      Format<span className="wb-btn-label">ted</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="wb-btn"
                    style={{ height: 22, fontSize: 11 }}
                    data-testid="mode-raw-btn"
                    data-active={!formatted}
                    title="Raw text"
                    onClick={() => setFormatted(false)}
                  >
                    Raw
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Visual Preview Stage */}
      <div
        className={inQuickLook ? "wb-preview-stage wb-preview-stage-ql" : "wb-preview-stage"}
        data-testid="preview-stage"
      >
        {renderPreviewStage()}
      </div>
    </div>
  );
}
