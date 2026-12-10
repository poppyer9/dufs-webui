import { useEffect, useMemo, useState } from "react";
import { parseCsvRows, parseJsonlRecords } from "./fileClassify";
import { escapeHtml, highlightCodeHtml, renderSanitizedMarkdown } from "./lazyFormatters";

export function CodeSliceView({
  text,
  language,
  showLineNumbers = true,
  testId = "code-preview",
}: {
  text: string;
  language?: string;
  showLineNumbers?: boolean;
  testId?: string;
}) {
  const [highlightedHtml, setHighlightedHtml] = useState<string>(() => escapeHtml(text));

  useEffect(() => {
    let cancelled = false;
    setHighlightedHtml(escapeHtml(text));
    void highlightCodeHtml(text, language).then((html) => {
      if (!cancelled) setHighlightedHtml(html);
    });
    return () => {
      cancelled = true;
    };
  }, [text, language]);

  const lineCount = useMemo(() => {
    if (!text) return 1;
    let count = 1;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) count++;
    }
    return count;
  }, [text]);

  return (
    <div className="wb-code-wrap" data-testid={testId}>
      {showLineNumbers && (
        <div className="wb-code-gutter mono tabular" aria-hidden="true">
          {Array.from({ length: lineCount }, (_, idx) => (
            <div key={idx}>{idx + 1}</div>
          ))}
        </div>
      )}
      <pre className="wb-code-pre mono">
        <code className="hljs" dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
      </pre>
    </div>
  );
}

export function MarkdownPreview({
  markdown,
  testId = "markdown-preview",
}: {
  markdown: string;
  testId?: string;
}) {
  const [html, setHtml] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    void renderSanitizedMarkdown(markdown).then((sanitized) => {
      if (!cancelled) setHtml(sanitized);
    });
    return () => {
      cancelled = true;
    };
  }, [markdown]);

  return <div className="wb-md" data-testid={testId} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function CsvTableView({ text, delimiter }: { text: string; delimiter: "," | "\t" }) {
  const rows = useMemo(() => parseCsvRows(text, delimiter, 300), [text, delimiter]);
  if (rows.length === 0) {
    return <div className="wb-preview-empty">Empty table</div>;
  }
  const [header, ...body] = rows;
  const colCount = Math.max(header.length, ...body.map((r) => r.length));

  return (
    <div className="wb-table-scroll" data-testid="csv-preview">
      <table className="wb-data-table tabular">
        <thead>
          <tr>
            <th className="wb-row-num">#</th>
            {Array.from({ length: colCount }, (_, c) => (
              <th key={c}>{header[c] ?? `col_${c + 1}`}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, rIdx) => (
            <tr key={rIdx}>
              <td className="wb-row-num">{rIdx + 1}</td>
              {Array.from({ length: colCount }, (_, c) => (
                <td key={c}>{row[c] ?? ""}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function JsonlTableView({
  text,
  partialStart,
  partialEnd,
}: {
  text: string;
  partialStart?: boolean;
  partialEnd?: boolean;
}) {
  const { rows } = useMemo(
    () => parseJsonlRecords(text, partialStart, partialEnd, 200),
    [text, partialStart, partialEnd],
  );
  if (rows.length === 0) {
    return <div className="wb-preview-empty">No JSONL records in slice</div>;
  }

  return (
    <div className="wb-table-scroll" data-testid="jsonl-preview">
      <table className="wb-data-table mono tabular">
        <thead>
          <tr>
            <th className="wb-row-num">Line</th>
            <th>Record</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.line}>
              <td className="wb-row-num">{row.line}</td>
              <td style={{ color: row.error ? "var(--ink-muted)" : "var(--ink-primary)" }}>
                {row.error ? String(row.value) : JSON.stringify(row.value)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
