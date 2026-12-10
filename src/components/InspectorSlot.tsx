import { Download, FileText, Folder } from "lucide-react";
import { isDirEntry } from "../api/dufsClient";
import { formatBytes, formatEntryKind, formatEntrySize, formatTimestamp } from "../lib/format";
import { useWorkbenchState, type WorkbenchStore } from "../state/workbenchStore";
import { EntryIcon } from "./EntryIcon";

export function InspectorSlot({ store }: { store: WorkbenchStore }) {
  const state = useWorkbenchState(store);
  if (!state.inspectorOpen) return null;

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = state.inspectorWidth;
    const onMove = (ev: MouseEvent) => store.setInspectorWidth(startWidth - (ev.clientX - startX));
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const selectedEntries = state.directory.paths.filter((e) => state.selection.selectedNames.has(e.name));
  const dirCount = state.directory.paths.filter(isDirEntry).length;
  const fileCount = state.directory.paths.length - dirCount;
  const totalBytes = state.directory.paths.reduce((acc, e) => acc + (isDirEntry(e) ? 0 : e.size), 0);

  return (
    <>
      <div className="wb-resize-handle" onMouseDown={startResize} title="Resize Inspector" />
      <aside className="wb-inspector" data-testid="inspector" style={{ width: state.inspectorWidth }}>
        {selectedEntries.length === 0 && (
          <div>
            <div
              style={{
                padding: "10px 12px",
                background: "var(--bg-elevated)",
                borderBottom: "1px solid var(--border-hairline)",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Folder size={15} color="var(--accent-folder)" />
              <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {state.directory.href}
              </div>
            </div>
            <div className="wb-meta-grid">
              <div className="wb-meta-key">Folders</div>
              <div className="wb-meta-val tabular">{dirCount}</div>
              <div className="wb-meta-key">Files</div>
              <div className="wb-meta-val tabular">{fileCount}</div>
              <div className="wb-meta-key">Total size</div>
              <div className="wb-meta-val mono tabular">{formatBytes(totalBytes)}</div>
              <div className="wb-meta-key">Access</div>
              <div className="wb-meta-val">
                {state.directory.allow_upload && state.directory.allow_delete
                  ? "read-write"
                  : state.directory.allow_upload
                    ? "append-only"
                    : "read-only"}
              </div>
            </div>
            <div style={{ padding: 12, color: "var(--ink-secondary)", fontSize: 12 }}>
              Select an entry to inspect metadata and preview contents.
            </div>
          </div>
        )}

        {selectedEntries.length === 1 && (
          <div>
            {(() => {
              const entry = selectedEntries[0];
              const isDir = isDirEntry(entry);
              const url = store.client.entryUrl(state.directory.href, entry.name, isDir);
              return (
                <>
                  <div
                    style={{
                      padding: "10px 12px",
                      background: "var(--bg-elevated)",
                      borderBottom: "1px solid var(--border-hairline)",
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <EntryIcon entry={entry} size={15} />
                    <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {entry.name}
                    </div>
                  </div>
                  <div className="wb-meta-grid">
                    <div className="wb-meta-key">Kind</div>
                    <div className="wb-meta-val">{formatEntryKind(entry)}</div>
                    <div className="wb-meta-key">Size</div>
                    <div className="wb-meta-val mono tabular">{formatEntrySize(entry)}</div>
                    <div className="wb-meta-key">Modified</div>
                    <div className="wb-meta-val mono tabular">{formatTimestamp(entry.mtime)}</div>
                    <div className="wb-meta-key">Permissions</div>
                    <div className="wb-meta-val">
                      {entry.allow_upload && entry.allow_delete
                        ? "read-write"
                        : entry.allow_upload
                          ? "upload-only"
                          : "read-only"}
                    </div>
                  </div>
                  <div style={{ padding: 12, display: "flex", gap: 8 }}>
                    {(!isDir || state.directory.allow_archive) && (
                      <a
                        className="wb-btn"
                        href={isDir ? `${url}?zip` : url}
                        download={isDir ? undefined : entry.name}
                      >
                        <Download size={13} />
                        {isDir ? "Download .zip" : "Download"}
                      </a>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {selectedEntries.length > 1 && (
          <div>
            <div
              style={{
                padding: "10px 12px",
                background: "var(--bg-elevated)",
                borderBottom: "1px solid var(--border-hairline)",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <FileText size={15} color="var(--accent-blue)" />
              <div style={{ fontWeight: 600, fontSize: 13 }}>{selectedEntries.length} selected</div>
            </div>
            <div className="wb-meta-grid">
              <div className="wb-meta-key">Total size</div>
              <div className="wb-meta-val mono tabular">
                {formatBytes(selectedEntries.reduce((acc, e) => acc + (isDirEntry(e) ? 0 : e.size), 0))}
              </div>
            </div>
            <div style={{ padding: "8px 12px", display: "flex", flexDirection: "column", gap: 4 }}>
              {selectedEntries.slice(0, 50).map((entry) => (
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
