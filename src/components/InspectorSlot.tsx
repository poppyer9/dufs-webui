import { useEffect, useState } from "react";
import { Download, FileText, Folder, FolderOpen, Link2, Maximize2 } from "lucide-react";
import { isDirEntry, type Entry } from "../api/dufsClient";
import { startHorizontalResize } from "../lib/dragResize";
import { formatAccessLabel, formatBytes } from "../lib/format";
import { buildDownloadTargets, triggerNativeDownloads } from "../operations/download";
import { InspectorBody } from "../preview/InspectorBody";
import type { PreviewEngine } from "../preview/PreviewEngine";
import { useWorkbenchState, type WorkbenchStore } from "../state/workbenchStore";
import { EntryIcon } from "./EntryIcon";

export interface InspectorSlotProps {
  store: WorkbenchStore;
  engine: PreviewEngine;
  onOpenQuickLook: (entryName: string) => void;
  onOpenEdit: (entry: Entry) => void;
  onRevealEntry?: (entry: Entry) => void;
  onCopySignedLink?: (entry: Entry) => void;
}

export function InspectorSlot({
  store,
  engine,
  onOpenQuickLook,
  onOpenEdit,
  onRevealEntry,
  onCopySignedLink,
}: InspectorSlotProps) {
  const state = useWorkbenchState(store);
  const [confirmBatchDownload, setConfirmBatchDownload] = useState(false);

  const visibleSource = state.searchResults ?? state.directory.paths;
  const selectedEntries = visibleSource.filter((e) => state.selection.selectedNames.has(e.name));

  const readmeEntry = state.directory.paths.find(
    (e) => !isDirEntry(e) && e.name.toLowerCase() === "readme.md",
  );

  useEffect(() => {
    setConfirmBatchDownload(false);
  }, [state.selection.selectedNames, state.directory.href]);

  if (!state.inspectorOpen) return null;

  const dirCount = state.directory.paths.filter(isDirEntry).length;
  const fileCount = state.directory.paths.length - dirCount;
  const totalBytes = state.directory.paths.reduce((acc, e) => acc + (isDirEntry(e) ? 0 : e.size), 0);
  const zipHref = `${store.client.dirUrl(state.directory.href)}?zip`;

  const triggerDownloads = (entries: Entry[]) => {
    const targets = buildDownloadTargets(store.client, state.directory.href, entries, state.directory.allow_archive);
    if (targets.length === 0) {
      store.setErrorBanner("Archive (.zip) downloads are disabled for folders.");
      return;
    }
    triggerNativeDownloads(targets);
  };

  const singleEntry = selectedEntries.length === 1 ? selectedEntries[0] : null;
  const showReveal = Boolean(singleEntry && state.searchResults !== null && onRevealEntry);
  const showSignedLink = Boolean(singleEntry && state.directory.auth && state.directory.user && onCopySignedLink);
  const extraToolbarActions =
    singleEntry && (showReveal || showSignedLink) ? (
      <>
        {showReveal && onRevealEntry && (
          <button
            type="button"
            className="wb-btn"
            data-testid="inspector-reveal-btn"
            onClick={() => onRevealEntry(singleEntry)}
            title="Reveal in Directory"
            aria-label="Reveal in Directory"
          >
            <FolderOpen size={12} />
            <span className="wb-btn-label">Reveal in Directory</span>
          </button>
        )}
        {showSignedLink && onCopySignedLink && (
          <button
            type="button"
            className="wb-btn"
            data-testid="inspector-signed-link-btn"
            disabled={isDirEntry(singleEntry) && !state.directory.allow_archive}
            title={
              isDirEntry(singleEntry) && !state.directory.allow_archive
                ? "Archive (.zip) downloads are disabled"
                : "Copy signed download link"
            }
            aria-label="Copy Signed Link"
            onClick={() => onCopySignedLink(singleEntry)}
          >
            <Link2 size={12} />
            <span className="wb-btn-label">Copy Signed Link</span>
          </button>
        )}
      </>
    ) : undefined;

  return (
    <>
      <div
        className="wb-resize-handle"
        onMouseDown={(e) => startHorizontalResize(e, state.inspectorWidth, -1, (w) => store.setInspectorWidth(w))}
        title="Resize Inspector"
      />
      <aside className="wb-inspector" data-testid="inspector" style={{ width: state.inspectorWidth }}>
        {selectedEntries.length === 0 && (
          <div className="wb-inspector-body-wrap">
            <div className="wb-inspector-header">
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <Folder size={15} color="var(--accent-folder)" />
                <div className="wb-inspector-title" title={state.directory.href}>
                  {state.directory.href}
                </div>
              </div>
              {state.directory.allow_archive && (
                <a className="wb-btn" style={{ height: 22, fontSize: 11 }} href={zipHref}>
                  <Download size={11} />
                  .zip
                </a>
              )}
            </div>

            <div className="wb-meta-grid">
              <div className="wb-meta-key">Folders</div>
              <div className="wb-meta-val tabular">{dirCount}</div>
              <div className="wb-meta-key">Files</div>
              <div className="wb-meta-val tabular">{fileCount}</div>
              <div className="wb-meta-key">Total size</div>
              <div className="wb-meta-val mono tabular">{formatBytes(totalBytes)}</div>
              <div className="wb-meta-key">Access</div>
              <div className="wb-meta-val">{formatAccessLabel(state.directory)}</div>
            </div>

            {readmeEntry ? (
              <>
                <div
                  className="wb-section-title"
                  style={{
                    padding: "6px 12px",
                    borderTop: "1px solid var(--border-subtle)",
                    background: "var(--bg-elevated)",
                  }}
                >
                  {readmeEntry.name}
                </div>
                <InspectorBody
                  store={store}
                  engine={engine}
                  entry={readmeEntry}
                  mode="idle-readme"
                  markdownTestId="inspector-readme"
                  onOpenQuickLook={() => onOpenQuickLook(readmeEntry.name)}
                  onOpenEdit={onOpenEdit}
                />
              </>
            ) : (
              <div style={{ padding: 12, color: "var(--ink-secondary)", fontSize: 12, lineHeight: 1.6 }}>
                <div>Select an entry to preview contents and metadata.</div>
                <div style={{ marginTop: 6, color: "var(--ink-muted)", fontSize: 11.5 }}>
                  Space: Quick Look · ↑↓: Step · /: Filter · Alt+L: Location
                </div>
              </div>
            )}
          </div>
        )}

        {singleEntry && (
          <InspectorBody
            store={store}
            engine={engine}
            entry={singleEntry}
            mode="inspector"
            extraToolbarActions={extraToolbarActions}
            onOpenQuickLook={() => onOpenQuickLook(singleEntry.name)}
            onOpenEdit={onOpenEdit}
          />
        )}

        {selectedEntries.length > 1 && (
          <div className="wb-inspector-body-wrap">
            <div className="wb-inspector-header">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <FileText size={15} color="var(--accent-blue)" />
                <div className="wb-inspector-title">{selectedEntries.length} selected</div>
              </div>
            </div>
            <div className="wb-meta-grid">
              <div className="wb-meta-key">Total size</div>
              <div className="wb-meta-val mono tabular">
                {formatBytes(selectedEntries.reduce((acc, e) => acc + (isDirEntry(e) ? 0 : e.size), 0))}
              </div>
            </div>
            <div className="wb-inspector-toolbar" data-testid="inspector-toolbar">
              <div className="wb-inspector-toolbar-actions">
                <button
                  type="button"
                  className="wb-btn"
                  data-active="true"
                  data-testid="inspector-quick-look-subset-btn"
                  title={`Quick Look (${selectedEntries.length})`}
                  aria-label={`Quick Look (${selectedEntries.length})`}
                  onClick={() => onOpenQuickLook(selectedEntries[0].name)}
                >
                  <Maximize2 size={12} />
                  <span className="wb-btn-label">Quick Look ({selectedEntries.length})</span>
                </button>
                <button
                  type="button"
                  className="wb-btn"
                  data-testid="inspector-batch-download-btn"
                  title={`Download (${selectedEntries.length})`}
                  aria-label={`Download (${selectedEntries.length})`}
                  onClick={() => {
                    if (selectedEntries.length > 10) {
                      setConfirmBatchDownload(true);
                    } else {
                      triggerDownloads(selectedEntries);
                    }
                  }}
                >
                  <Download size={12} />
                  <span className="wb-btn-label">Download ({selectedEntries.length})</span>
                </button>
              </div>
            </div>
            {confirmBatchDownload && (
              <div className="wb-banner wb-banner-info">
                <span>Download {selectedEntries.length} items?</span>
                <div className="wb-toolbar-group">
                  <button
                    type="button"
                    className="wb-btn"
                    onClick={() => {
                      setConfirmBatchDownload(false);
                      triggerDownloads(selectedEntries);
                    }}
                  >
                    Confirm
                  </button>
                  <button type="button" className="wb-btn" onClick={() => setConfirmBatchDownload(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            <div data-testid="inspector-multi-list" style={{ padding: "8px 12px", display: "flex", flexDirection: "column", gap: 4, flex: 1, minHeight: 0, overflowY: "auto" }}>
              {selectedEntries.slice(0, 80).map((entry) => (
                <div key={entry.name} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <EntryIcon entry={entry} size={13} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.name}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>
    </>
  );
}
