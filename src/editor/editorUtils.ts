export interface IndentEditResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export function applyIndentEdit(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  outdent: boolean,
): IndentEditResult {
  // Collapsed caret + Tab inserts 2 spaces directly
  if (!outdent && selectionStart === selectionEnd) {
    const value = text.slice(0, selectionStart) + "  " + text.slice(selectionEnd);
    return {
      value,
      selectionStart: selectionStart + 2,
      selectionEnd: selectionStart + 2,
    };
  }

  const lineStart = text.lastIndexOf("\n", Math.max(0, selectionStart - 1)) + 1;
  const effectiveEnd =
    selectionEnd > selectionStart && text[selectionEnd - 1] === "\n" ? selectionEnd - 1 : selectionEnd;
  const nextNewline = text.indexOf("\n", effectiveEnd);
  const blockEnd = nextNewline === -1 ? text.length : nextNewline;

  const lines = text.slice(lineStart, blockEnd).split("\n");
  let firstDelta = 0;
  let totalDelta = 0;

  const updatedLines = lines.map((line, idx) => {
    if (!outdent) {
      if (idx === 0) firstDelta = 2;
      totalDelta += 2;
      return `  ${line}`;
    }
    const match = /^(?: {1,2}|\t)/.exec(line);
    const removed = match ? match[0].length : 0;
    if (idx === 0) {
      const offsetInFirstLine = Math.max(0, selectionStart - lineStart);
      firstDelta = -Math.min(removed, offsetInFirstLine);
    }
    totalDelta -= removed;
    return line.slice(removed);
  });

  const value = text.slice(0, lineStart) + updatedLines.join("\n") + text.slice(blockEnd);
  const nextStart = Math.max(lineStart, selectionStart + firstDelta);
  const nextEnd = Math.max(nextStart, selectionEnd + totalDelta);
  return {
    value,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
  };
}
