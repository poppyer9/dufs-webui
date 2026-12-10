import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";

export type ConflictAction = "overwrite" | "skip" | "keep-both";

export interface ConflictPrompt {
  sourceName: string;
  destDir: string;
  canOverwrite: boolean; // false when !destDirAllowDelete
  remainingCount: number;
}

export interface ConflictDecision {
  action: ConflictAction;
  applyToAll: boolean;
}

export interface ConflictResolverProps {
  prompt: ConflictPrompt;
  onResolve: (decision: ConflictDecision) => void;
  onCancel: () => void;
}

export function ConflictResolver({ prompt, onResolve, onCancel }: ConflictResolverProps) {
  const [applyToAll, setApplyToAll] = useState(false);

  useEffect(() => {
    setApplyToAll(false);
  }, [prompt.sourceName, prompt.destDir]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onCancel]);

  return (
    <div
      className="wb-modal-backdrop"
      data-testid="conflict-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Resolve file conflict"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="wb-dialog" style={{ width: "min(440px, 92vw)" }}>
        <div className="wb-ql-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <AlertTriangle size={15} color="var(--accent-amber)" />
            <span style={{ fontWeight: 600, fontSize: 13 }}>Destination Conflict</span>
          </div>
          <button type="button" className="wb-btn wb-btn-icon" aria-label="Cancel" onClick={onCancel}>
            <X size={13} />
          </button>
        </div>

        <div className="wb-dialog-body">
          <div style={{ fontSize: 13, lineHeight: 1.5 }}>
            An entry named <strong className="mono">{prompt.sourceName}</strong> already exists in{" "}
            <span className="mono">{prompt.destDir}</span>.
          </div>

          {!prompt.canOverwrite && (
            <div className="wb-banner wb-banner-info" style={{ borderRadius: 4, border: "1px solid var(--border-hairline)" }}>
              <span>Overwrite is unavailable because deletion is disabled or the existing entry is read-only.</span>
            </div>
          )}

          {prompt.remainingCount > 1 && (
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--ink-secondary)", cursor: "pointer" }}>
              <input
                type="checkbox"
                data-testid="conflict-apply-all"
                checked={applyToAll}
                onChange={(e) => setApplyToAll(e.target.checked)}
              />
              <span>Apply to all {prompt.remainingCount} conflicts</span>
            </label>
          )}
        </div>

        <div className="wb-dialog-footer">
          <button
            type="button"
            className="wb-btn"
            data-testid="conflict-skip-btn"
            onClick={() => onResolve({ action: "skip", applyToAll })}
          >
            Skip
          </button>
          <button
            type="button"
            className="wb-btn"
            data-testid="conflict-keep-both-btn"
            onClick={() => onResolve({ action: "keep-both", applyToAll })}
          >
            Keep Both
          </button>
          <button
            type="button"
            className="wb-btn wb-btn-danger"
            data-testid="conflict-overwrite-btn"
            disabled={!prompt.canOverwrite}
            title={prompt.canOverwrite ? "Replace existing destination entry" : "Cannot overwrite: deletion is disabled or destination is read-only"}
            onClick={() => onResolve({ action: "overwrite", applyToAll })}
          >
            Overwrite
          </button>
        </div>
      </div>
    </div>
  );
}
