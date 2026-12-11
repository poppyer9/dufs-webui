import { describe, expect, test } from "bun:test";
import { rewriteDistHtml } from "../../scripts/postbuild";
import { formatBuildVersion, resolveBuildEpoch } from "../../scripts/version";

describe("Build-epoch versioning (0.1.<epoch>)", () => {
  test("formats major.minor.<epoch> from package base version and unix epoch seconds", () => {
    expect(formatBuildVersion("0.1.0", 1765422600)).toBe("0.1.1765422600");
    expect(formatBuildVersion("0.1.99", 1765422600.9)).toBe("0.1.1765422600");
    expect(() => formatBuildVersion("invalid", 1765422600)).toThrow();
    expect(() => formatBuildVersion("0.1.0", -1)).toThrow();
  });

  test("resolves SOURCE_DATE_EPOCH when valid and falls back to nowMs otherwise", () => {
    expect(resolveBuildEpoch({ SOURCE_DATE_EPOCH: "1765422700" }, 1_800_000_000_000)).toBe(1765422700);
    expect(resolveBuildEpoch({}, 1_765_422_800_500)).toBe(1765422800);
    expect(() => resolveBuildEpoch({ SOURCE_DATE_EPOCH: "not-a-number" }, 1_765_422_800_000)).toThrow();
  });
});

describe("postbuild favicon and version placeholder enforcement", () => {
  test("rewrites ./favicon.ico and /favicon.ico to __ASSETS_PREFIX__favicon.ico and rejects unreplaced __APP_VERSION__", () => {
    const html = [
      '<!doctype html><html><head>',
      '<meta name="app-version" content="0.1.1765422600" />',
      '<link rel="icon" type="image/png" sizes="128x128" href="./assets/favicon-abc123.png" />',
      '<link rel="icon" type="image/x-icon" href="./favicon.ico" />',
      '<script type="module" crossorigin src="/assets/index-abc123.js"></script>',
      '</head><body><template id="index-data">__INDEX_DATA__</template></body></html>',
    ].join("");
    const out = rewriteDistHtml(html);
    expect(out).toContain('href="__ASSETS_PREFIX__assets/favicon-abc123.png"');
    expect(out).toContain('href="__ASSETS_PREFIX__favicon.ico"');
    expect(out).not.toContain('href="./favicon.ico"');

    const unreplacedVersion = html.replace("0.1.1765422600", "__APP_VERSION__");
    expect(() => rewriteDistHtml(unreplacedVersion)).toThrow();
  });
});
