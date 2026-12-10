import { useState, useSyncExternalStore } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { formatBytes, formatDuration } from "../lib/format";
import type { TransferItemSnapshot, TransferQueue } from "./transferQueue";

function renderStatusBadge(item: TransferItemSnapshot) {
  switch (item.status) {
    case "completed":
      return <CheckCircle2 size={13} color="var(--accent-green, #3fb950)" />;
    case "failed":
      return <AlertCircle size={13} color="var(--accent-danger)" />;
    case "paused":
      return <Pause size={13} color="var(--accent-amber)" />;
    case "cancelled":
      return <X size={13} color="var(--ink-muted)" />;
    default:
      return <Upload size={13} color="var(--accent-blue)" />;
  }
}

export function TransferDrawer({ queue }: { queue: TransferQueue }) {
  const snapshot = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);
  const [collapsed, setCollapsed] = useState(false);

  if (snapshot.items.length === 0) return null;

  const activeCount = snapshot.activeAndQueuedCount;
  const headerTitle =
    activeCount > 0
      ? `Uploading ${activeCount} ${activeCount === 1 ? "item" : "items"}`
      : snapshot.failedCount > 0
        ? `${snapshot.failedCount} failed · ${snapshot.completedCount} completed`
        : `${snapshot.completedCount} ${snapshot.completedCount === 1 ? "transfer" : "transfers"} complete`;

  const speedText =
    activeCount > 0 && snapshot.totalSpeedBytesPerSec > 0
      ? `${formatBytes(snapshot.totalSpeedBytesPerSec)}/s · ETA ${formatDuration(snapshot.overallEtaSeconds)}`
      : null;

  return (
    <section
      className="wb-transfer-drawer"
      data-testid="transfer-drawer"
      aria-label="Transfers"
    >
      <div className="wb-transfer-header" onClick={() => setCollapsed((c) => !c)}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
          <Upload size={13} color="var(--accent-blue)" style={{ flexShrink: 0 }} />
          <span style={{ fontWeight: 600, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {headerTitle}
          </span>
          {speedText && (
            <span className="mono tabular" data-testid="transfer-speed-eta" style={{ fontSize: 11, color: "var(--ink-secondary)" }}>
              {speedText}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          {snapshot.items.some((it) => it.status === "completed" || it.status === "cancelled") && (
            <button
              type="button"
              className="wb-btn"
              data-testid="transfer-clear-btn"
              style={{ height: 22, padding: "0 6px", fontSize: 11 }}
              onClick={(e) => {
                e.stopPropagation();
                queue.clearFinished();
              }}
            >
              Clear
            </button>
          )}
          <button
            type="button"
            className="wb-btn wb-btn-icon"
            data-testid="transfer-toggle-btn"
            aria-label={collapsed ? "Expand transfer drawer" : "Collapse transfer drawer"}
            style={{ width: 22, height: 22 }}
            onClick={(e) => {
              e.stopPropagation();
              setCollapsed((c) => !c);
            }}
          >
            {collapsed ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="wb-transfer-list" data-testid="transfer-list">
          {snapshot.items.map((item) => {
            const pct =
              item.totalBytes > 0
                ? Math.min(100, Math.round((item.uploadedBytes / item.totalBytes) * 100))
                : item.status === "completed"
                  ? 100
                  : 0;
            return (
              <div
                key={item.id}
                className="wb-transfer-row"
                data-testid={`transfer-item-${item.id}`}
                data-transfer-status={item.status}
                data-transfer-path={item.relativePath}
              >
                <div className="wb-transfer-row-top">
                  <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
                    {renderStatusBadge(item)}
                    <span
                      className="mono"
                      title={`${item.destDir === "/" ? "" : item.destDir}/${item.relativePath}`}
                      style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                    >
                      {item.relativePath}
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                    {(item.status === "uploading" || item.status === "queued") && (
                      <button
                        type="button"
                        className="wb-btn wb-btn-icon"
                        data-testid="transfer-pause-btn"
                        title="Pause"
                        style={{ width: 20, height: 20 }}
                        onClick={() => queue.pause(item.id)}
                      >
                        <Pause size={11} />
                      </button>
                    )}
                    {item.status === "paused" && (
                      <button
                        type="button"
                        className="wb-btn wb-btn-icon"
                        data-testid="transfer-resume-btn"
                        title="Resume (HEAD + PATCH)"
                        style={{ width: 20, height: 20 }}
                        onClick={() => void queue.retry(item.id)}
                      >
                        <Play size={11} />
                      </button>
                    )}
                    {item.status === "failed" && (
                      <button
                        type="button"
                        className="wb-btn wb-btn-icon"
                        data-testid="transfer-retry-btn"
                        title="Retry (HEAD + PATCH)"
                        style={{ width: 20, height: 20 }}
                        onClick={() => void queue.retry(item.id)}
                      >
                        <RotateCcw size={11} />
                      </button>
                    )}
                    {item.status !== "completed" && item.status !== "cancelled" && (
                      <button
                        type="button"
                        className="wb-btn wb-btn-icon"
                        data-testid="transfer-cancel-btn"
                        title="Cancel"
                        style={{ width: 20, height: 20 }}
                        onClick={() => queue.cancel(item.id)}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="wb-transfer-progress-track">
                  <div
                    className="wb-transfer-progress-fill"
                    data-status={item.status}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="wb-transfer-row-meta mono tabular">
                  <span>
                    {formatBytes(item.uploadedBytes)} / {formatBytes(item.totalBytes)} ({pct}%)
                  </span>
                  <span>
                    {item.status === "uploading" && item.speedBytesPerSec > 0
                      ? `${formatBytes(item.speedBytesPerSec)}/s · ${formatDuration(item.etaSeconds)}`
                      : item.error
                        ? item.error
                        : item.status}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
