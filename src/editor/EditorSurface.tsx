import { useEffect, useMemo, useRef } from "react";
import { Save, X } from "lucide-react";
import { applyIndentEdit } from "./editorUtils";

export interface EditorSurfaceProps {
  value: string;
  language?: string;
  readOnly: boolean;
  dirty: boolean;
  saving: boolean;
  onChange: (next: string) => void;
  onSave: () => void;
  onClose: () => void;
}

export function EditorSurface({
  value,
  language,
  readOnly,
  dirty,
  saving,
  onChange,
  onSave,
  onClose,
}: EditorSurfaceProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const lineCount = useMemo(() => {
    if (!value) return 1;
    let count = 1;
    for (let i = 0; i < value.length; i++) {
      if (value.charCodeAt(i) === 10) count++;
    }
    return count;
  }, [value]);

  const syncScroll = () => {
    if (textareaRef.current && gutterRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!readOnly && !saving && dirty) {
          onSave();
        }
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [readOnly, saving, dirty, onSave]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (!readOnly && !saving) onSave();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === "Tab" && !readOnly) {
      e.preventDefault();
      const el = e.currentTarget;
      const res = applyIndentEdit(value, el.selectionStart, el.selectionEnd, e.shiftKey);
      onChange(res.value);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = res.selectionStart;
          textareaRef.current.selectionEnd = res.selectionEnd;
        }
      });
    }
  };

  return (
    <div className="wb-editor-shell" data-testid="editor-surface">
      <div className="wb-editor-bar">
        <div className="wb-toolbar-group">
          {language && <span className="wb-badge">{language}</span>}
          {readOnly && (
            <span className="wb-badge" style={{ color: "var(--accent-amber)" }}>
              Read-only
            </span>
          )}
          {dirty && (
            <span className="wb-badge" data-testid="editor-dirty-badge" style={{ color: "var(--accent-amber)" }}>
              • Modified
            </span>
          )}
        </div>
        <div className="wb-toolbar-group">
          <button
            type="button"
            className="wb-btn"
            data-testid="editor-save-btn"
            data-active={dirty && !readOnly}
            disabled={readOnly || saving || !dirty}
            onClick={onSave}
            title="Save changes (Ctrl+S)"
          >
            <Save size={13} />
            <span>{saving ? "Saving…" : "Save (Ctrl+S)"}</span>
          </button>
          <button
            type="button"
            className="wb-btn"
            data-testid="editor-exit-btn"
            onClick={onClose}
            title="Exit editor (Esc)"
          >
            <X size={13} />
            <span>Exit Edit</span>
          </button>
        </div>
      </div>

      <div className="wb-editor-body">
        <div ref={gutterRef} className="wb-editor-gutter mono tabular" aria-hidden="true">
          {Array.from({ length: lineCount }, (_, idx) => (
            <div key={idx}>{idx + 1}</div>
          ))}
        </div>
        <textarea
          ref={textareaRef}
          className="wb-editor"
          data-testid="editor-textarea"
          value={value}
          readOnly={readOnly}
          spellCheck={false}
          autoFocus
          onScroll={syncScroll}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
        />
      </div>
    </div>
  );
}
