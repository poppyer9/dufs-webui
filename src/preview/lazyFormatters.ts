interface HljsCore {
  getLanguage(name: string): unknown;
  registerLanguage(name: string, fn: unknown): void;
  highlight(code: string, options: { language: string; ignoreIllegals?: boolean }): { value: string };
}

let markdownDepsPromise: Promise<{
  marked: typeof import("marked").marked;
  sanitize: (dirty: string) => string;
}> | null = null;

let hljsPromise: Promise<HljsCore> | null = null;

const LANGUAGE_LOADERS: Record<string, () => Promise<{ default?: unknown }>> = {
  typescript: () => import("highlight.js/lib/languages/typescript"),
  javascript: () => import("highlight.js/lib/languages/javascript"),
  python: () => import("highlight.js/lib/languages/python"),
  rust: () => import("highlight.js/lib/languages/rust"),
  go: () => import("highlight.js/lib/languages/go"),
  java: () => import("highlight.js/lib/languages/java"),
  c: () => import("highlight.js/lib/languages/c"),
  cpp: () => import("highlight.js/lib/languages/cpp"),
  csharp: () => import("highlight.js/lib/languages/csharp"),
  ruby: () => import("highlight.js/lib/languages/ruby"),
  php: () => import("highlight.js/lib/languages/php"),
  bash: () => import("highlight.js/lib/languages/bash"),
  powershell: () => import("highlight.js/lib/languages/powershell"),
  sql: () => import("highlight.js/lib/languages/sql"),
  yaml: () => import("highlight.js/lib/languages/yaml"),
  ini: () => import("highlight.js/lib/languages/ini"),
  xml: () => import("highlight.js/lib/languages/xml"),
  css: () => import("highlight.js/lib/languages/css"),
  scss: () => import("highlight.js/lib/languages/scss"),
  less: () => import("highlight.js/lib/languages/less"),
  markdown: () => import("highlight.js/lib/languages/markdown"),
  json: () => import("highlight.js/lib/languages/json"),
  diff: () => import("highlight.js/lib/languages/diff"),
  dockerfile: () => import("highlight.js/lib/languages/dockerfile"),
  makefile: () => import("highlight.js/lib/languages/makefile"),
  accesslog: () => import("highlight.js/lib/languages/accesslog"),
  lua: () => import("highlight.js/lib/languages/lua"),
  nix: () => import("highlight.js/lib/languages/nix"),
  kotlin: () => import("highlight.js/lib/languages/kotlin"),
  swift: () => import("highlight.js/lib/languages/swift"),
  r: () => import("highlight.js/lib/languages/r"),
  dart: () => import("highlight.js/lib/languages/dart"),
};

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function renderSanitizedMarkdown(markdown: string): Promise<string> {
  if (!markdownDepsPromise) {
    markdownDepsPromise = Promise.all([import("marked"), import("dompurify")]).then(([markedMod, purifyMod]) => {
      const purify = purifyMod.default;
      return {
        marked: markedMod.marked,
        sanitize: (dirty: string) =>
          purify.sanitize(dirty, {
            FORBID_TAGS: ["style", "script", "iframe", "object", "embed"],
          }),
      };
    });
  }
  const { marked, sanitize } = await markdownDepsPromise;
  const rawHtml = await marked.parse(markdown, { gfm: true, breaks: false });
  return sanitize(rawHtml);
}

export async function highlightCodeHtml(code: string, language?: string): Promise<string> {
  if (!language || language === "plaintext" || code.length > 262_144) {
    return escapeHtml(code);
  }
  const loader = LANGUAGE_LOADERS[language];
  if (!loader) {
    return escapeHtml(code);
  }
  if (!hljsPromise) {
    hljsPromise = import("highlight.js/lib/core").then((mod) => ((mod as { default?: HljsCore }).default ?? mod) as HljsCore);
  }
  try {
    const hljs = await hljsPromise;
    if (!hljs.getLanguage(language)) {
      const langMod = await loader();
      const fn = typeof langMod === "function" ? langMod : langMod.default;
      if (!fn) return escapeHtml(code);
      hljs.registerLanguage(language, fn);
    }
    return hljs.highlight(code, { language, ignoreIllegals: true }).value;
  } catch {
    return escapeHtml(code);
  }
}
