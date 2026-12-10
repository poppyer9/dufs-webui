import { useEffect, useRef, useState } from "react";
import { FolderOpen, Search, X } from "lucide-react";
import {
  formatDufsErrorMessage,
  isDirEntry,
  type Entry,
} from "../api/dufsClient";
import { EntryIcon } from "../components/EntryIcon";
import { formatEntrySize } from "../lib/format";
import type { WorkbenchStore } from "../state/workbenchStore";
import { resolveSearchHitReveal } from "./searchUtils";

export interface RecursiveSearchModalProps {
  store: WorkbenchStore;
  dirHref: string;
  initialQuery: string;
  onClose: () => void;
}

export function RecursiveSearchModal({
  store,
  dirHref,
  initialQuery,
  onClose,
}: RecursiveSearchModalProps) {
  const [query, setQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Entry[] | null>(null);
  const [submittedQuery, setSubmittedQuery] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    return () => abortRef.current?.abort();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const runSearch = async (rawTerm: string, applyToPane: boolean) => {
    const trimmed = rawTerm.trim();
    if (!trimmed) {
      store.setSearchState(null, null);
      setResults(null);
      setSubmittedQuery(null);
      if (applyToPane) onClose();
      return;
    }

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setLoading(true);
    setError(null);
    try {
      const data = await store.client.searchDirectory(dirHref, trimmed, ac.signal);
      if (ac.signal.aborted) return;
      setResults(data.paths);
      setSubmittedQuery(trimmed);
      setLoading(false);
      if (applyToPane) {
        store.setSearchState(trimmed, data.paths);
        onClose();
      }
    } catch (err) {
      if (ac.signal.aborted || (err as Error)?.name === "AbortError") return;
      setLoading(false);
      setError(formatDufsErrorMessage(err));
    }
  };

  return (
    <div
      className="wb-modal-backdrop"
      data-testid="search-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Recursive Search"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="wb-dialog" style={{ width: "min(640px, 92vw)", maxHeight: "76vh" }}>
        <div className="wb-ql-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Search size={15} color="var(--accent-blue)" />
            <span style={{ fontWeight: 600, fontSize: 13 }}>
              Recursive Search in <span className="mono">{dirHref}</span>
            </span>
          </div>
          <button type="button" className="wb-btn wb-btn-icon" aria-label="Close" onClick={onClose}>
            <X size={13} />
          </button>
        </div>

        <form
          className="wb-search-form"
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query, true);
          }}
        >
          <input
            ref={inputRef}
            className="wb-text-input"
            data-testid="recursive-search-input"
            placeholder="Search filenames recursively (e.g. step40k, .log, readme)…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            className="wb-btn"
            data-testid="recursive-search-preview-btn"
            disabled={loading || !query.trim()}
            onClick={() => void runSearch(query, false)}
          >
            Preview Hits
          </button>
          <button
            type="submit"
            className="wb-btn wb-btn-primary"
            data-testid="recursive-search-submit-btn"
            disabled={loading}
          >
            {loading ? "Searching…" : "Show in Pane"}
          </button>
        </form>

        {error && (
          <div className="wb-banner wb-banner-error" role="alert">
            <span>{error}</span>
          </div>
        )}

        {results !== null && (
          <div className="wb-search-results" data-testid="search-modal-results">
            <div style={{ padding: "6px 12px", fontSize: 11.5, color: "var(--ink-secondary)", borderBottom: "1px solid var(--border-subtle)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>
                {results.length} {results.length === 1 ? "match" : "matches"} for &ldquo;{submittedQuery}&rdquo;
              </span>
              {results.length > 0 && (
                <button
                  type="button"
                  className="wb-btn"
                  style={{ height: 22, fontSize: 11 }}
                  onClick={() => {
                    store.setSearchState(submittedQuery, results);
                    onClose();
                  }}
                >
                  Open all in Directory Pane
                </button>
              )}
            </div>
            <div style={{ overflowY: "auto", maxHeight: 340 }}>
              {results.length === 0 ? (
                <div style={{ padding: 20, textAlign: "center", color: "var(--ink-secondary)", fontSize: 12.5 }}>
                  No matching entries found.
                </div>
              ) : (
                results.map((entry) => {
                  const reveal = resolveSearchHitReveal(dirHref, entry.name);
                  return (
                    <div
                      key={entry.name}
                      className="wb-search-hit-row"
                      data-search-hit={entry.name}
                    >
                      <div
                        style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1, cursor: "pointer" }}
                        onClick={() => {
                          if (submittedQuery) store.setSearchState(submittedQuery, results);
                          store.selectSingle(entry.name);
                          onClose();
                        }}
                      >
                        <EntryIcon entry={entry} size={14} />
                        <span className="mono" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {entry.name}
                        </span>
                      </div>
                      <span className="mono tabular" style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                        {isDirEntry(entry) ? "dir" : formatEntrySize(entry)}
                      </span>
                      <button
                        type="button"
                        className="wb-btn"
                        data-testid="search-reveal-btn"
                        style={{ height: 22, fontSize: 11 }}
                        title={`Reveal in ${reveal.parentHref}`}
                        onClick={() => {
                          onClose();
                          void store.navigateTo(reveal.parentHref, { focusName: reveal.targetName });
                        }}
                      >
                        <FolderOpen size={11} />
                        <span>Reveal</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
