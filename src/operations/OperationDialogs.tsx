import { useEffect, useRef, useState } from "react";
import { Download, FilePlus, FolderPlus, Trash2, X } from "lucide-react";
import type { Entry } from "../api/dufsClient";

export interface NameInputDialogProps {
  kind: "folder" | "file";
  currentDir: string;
  onSubmit: (name: string) => Promise<void> | void;
  onCancel: () => void;
}

export function validateEntryName(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Name cannot be empty.";
  if (trimmed === "." || trimmed === "..") return "Invalid name.";
  if (trimmed.includes("/") || trimmed.includes("\\")) return "Name cannot contain path separators.";
  return null;
}

export function NameInputDialog({ kind, currentDir, onSubmit, onCancel }: NameInputDialogProps) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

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

  const title = kind === "folder" ? "New Folder" : "New File";
  const placeholder = kind === "folder" ? "folder-name" : "notes.md";

  return (
    <div
      className="wb-modal-backdrop"
      data-testid={kind === "folder" ? "new-folder-modal" : "new-file-modal"}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onCancel();
      }}
    >
      <form
        className="wb-dialog"
        style={{ width: "min(400px, 92vw)" }}
        onSubmit={async (e) => {
          e.preventDefault();
          const validationError = validateEntryName(value);
          if (validationError) {
            setError(validationError);
            return;
          }
          setSubmitting(true);
          setError(null);
          try {
            await onSubmit(value.trim());
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setSubmitting(false);
          }
        }}
      >
        <div className="wb-ql-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {kind === "folder" ? <FolderPlus size={15} color="var(--accent-folder)" /> : <FilePlus size={15} color="var(--accent-blue)" />}
            <span style={{ fontWeight: 600, fontSize: 13 }}>{title}</span>
          </div>
          <button type="button" className="wb-btn wb-btn-icon" aria-label="Cancel" onClick={onCancel}>
            <X size={13} />
          </button>
        </div>

        <div className="wb-dialog-body">
          <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
            Create inside <span className="mono">{currentDir}</span>
          </div>
          <input
            ref={inputRef}
            className="wb-text-input mono"
            data-testid="name-dialog-input"
            placeholder={placeholder}
            value={value}
            disabled={submitting}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) setError(null);
            }}
          />
          {error && (
            <div style={{ fontSize: 12, color: "var(--accent-danger)" }} role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="wb-dialog-footer">
          <button type="button" className="wb-btn" onClick={onCancel} disabled={submitting}>
            Cancel
          </button>
          <button type="submit" className="wb-btn wb-btn-primary" data-testid="name-dialog-submit" disabled={submitting}>
            {submitting ? "Creating…" : "Create"}
          </button>
        </div>
      </form>
    </div>
  );
}

export interface DeleteConfirmDialogProps {
  entries: readonly Entry[];
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
}

export function DeleteConfirmDialog({ entries, onConfirm, onCancel }: DeleteConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const confirmRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    confirmRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) onCancel();
      } else if (e.key === "Enter" && !busy) {
        e.preventDefault();
        e.stopPropagation();
        setBusy(true);
        void Promise.resolve(onConfirm()).finally(() => setBusy(false));
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [busy, onCancel, onConfirm]);

  return (
    <div
      className="wb-modal-backdrop"
      data-testid="delete-confirm-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Confirm delete"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="wb-dialog" style={{ width: "min(420px, 92vw)" }}>
        <div className="wb-ql-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Trash2 size={15} color="var(--accent-danger)" />
            <span style={{ fontWeight: 600, fontSize: 13 }}>
              Delete {entries.length === 1 ? entries[0].name : `${entries.length} entries`}?
            </span>
          </div>
          <button type="button" className="wb-btn wb-btn-icon" aria-label="Cancel" onClick={onCancel} disabled={busy}>
            <X size={13} />
          </button>
        </div>

        <div className="wb-dialog-body">
          <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", lineHeight: 1.5 }}>
            {entries.length === 1 ? (
              <>
                Permanently delete <strong className="mono">{entries[0].name}</strong>? This action cannot be undone.
              </>
            ) : (
              <>Permanently delete {entries.length} selected entries? This action cannot be undone.</>
            )}
          </div>
          {entries.length > 1 && (
            <div className="wb-dialog-list mono">
              {entries.slice(0, 8).map((item) => (
                <div key={item.name}>{item.name}</div>
              ))}
              {entries.length > 8 && <div>…and {entries.length - 8} more</div>}
            </div>
          )}
        </div>

        <div className="wb-dialog-footer">
          <button type="button" className="wb-btn" data-testid="delete-cancel-btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="button"
            className="wb-btn wb-btn-danger"
            data-testid="delete-confirm-btn"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void Promise.resolve(onConfirm()).finally(() => setBusy(false));
            }}
          >
            {busy ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
}

export interface BatchDownloadConfirmDialogProps {
  count: number;
  onConfirm: () => void;
  onCancel: () => void;
}

export function BatchDownloadConfirmDialog({ count, onConfirm, onCancel }: BatchDownloadConfirmDialogProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        onConfirm();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onCancel, onConfirm]);

  return (
    <div
      className="wb-modal-backdrop"
      data-testid="batch-download-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Confirm batch download"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="wb-dialog" style={{ width: "min(400px, 92vw)" }}>
        <div className="wb-ql-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Download size={15} color="var(--accent-blue)" />
            <span style={{ fontWeight: 600, fontSize: 13 }}>Download {count} items?</span>
          </div>
          <button type="button" className="wb-btn wb-btn-icon" aria-label="Cancel" onClick={onCancel}>
            <X size={13} />
          </button>
        </div>
        <div className="wb-dialog-body" style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
          This will start {count} separate browser downloads.
        </div>
        <div className="wb-dialog-footer">
          <button type="button" className="wb-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="wb-btn wb-btn-primary" data-testid="batch-download-confirm-btn" onClick={onConfirm}>
            Download All
          </button>
        </div>
      </div>
    </div>
  );
}
