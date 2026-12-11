import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const distHtmlPath = resolve(import.meta.dirname, "../dist/index.html");

export function rewriteDistHtml(html: string): string {
  const rewritten = html
    .replace(/(src|href)=(["'])(?:\.\/|\/)(assets\/|favicon\.ico)/g, "$1=$2__ASSETS_PREFIX__$3")
    .replace(/crossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?\s*/g, "");

  if (!rewritten.includes('<template id="index-data">__INDEX_DATA__</template>')) {
    throw new Error("postbuild failed: missing <template id=\"index-data\">__INDEX_DATA__</template> in dist/index.html");
  }

  if (rewritten.includes("__APP_VERSION__")) {
    throw new Error("postbuild failed: unreplaced __APP_VERSION__ placeholder in dist/index.html");
  }

  const assetsPrefixMatches = rewritten.match(/__ASSETS_PREFIX__/g) ?? [];
  if (assetsPrefixMatches.length < 1) {
    throw new Error("postbuild failed: missing __ASSETS_PREFIX__ asset references in dist/index.html");
  }

  if (/(src|href)=["'](?:\.\/|\/)(?:assets\/|favicon\.ico)/.test(rewritten)) {
    throw new Error("postbuild failed: unrewritten root asset reference remains in dist/index.html");
  }

  return rewritten;
}

if (import.meta.main) {
  const original = readFileSync(distHtmlPath, "utf8");
  const updated = rewriteDistHtml(original);
  writeFileSync(distHtmlPath, updated, "utf8");
  console.log(`postbuild: rewrote ${distHtmlPath} successfully.`);
}
