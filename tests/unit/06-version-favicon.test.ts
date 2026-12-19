import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { rewriteDistHtml } from "../../scripts/postbuild";
import {
  formatBuildDate,
  formatBuildVersion,
  resolveBuildEpoch,
  resolveExactGitTags,
  resolveGitSha,
} from "../../scripts/version";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

describe("Build versioning (0.1.0-<date>.<sha>)", () => {
  test("formats <major>.<minor>.<patch>-<YYYYMMDD>.<sha> from base version, epoch, and sha", () => {
    expect(formatBuildVersion("0.1.0", { epochSeconds: 1765422600, sha: "3f52943" })).toBe(
      "0.1.0-20251211.3f52943",
    );
    expect(
      formatBuildVersion("0.1.0-alpha.1+build", { epochSeconds: 1765422600.9, sha: "ABC1234" }),
    ).toBe("0.1.0-20251211.abc1234");
    expect(() => formatBuildVersion("invalid", { epochSeconds: 1765422600, sha: "3f52943" })).toThrow();
    expect(() => formatBuildVersion("0.1.0", { epochSeconds: -1, sha: "3f52943" })).toThrow();
    expect(() => formatBuildVersion("0.1.0", { epochSeconds: 1765422600, sha: "bad/sha" })).toThrow();
  });

  test("resolves SOURCE_DATE_EPOCH and formats UTC YYYYMMDD date", () => {
    expect(resolveBuildEpoch({ SOURCE_DATE_EPOCH: "1765422700" }, 1_800_000_000_000)).toBe(1765422700);
    expect(resolveBuildEpoch({}, 1_765_422_800_500)).toBe(1765422800);
    expect(() => resolveBuildEpoch({ SOURCE_DATE_EPOCH: "not-a-number" }, 1_765_422_800_000)).toThrow();
    expect(formatBuildDate(1765422600)).toBe("20251211");
    expect(() => formatBuildDate(-1)).toThrow();
  });

  test("resolves short git SHA in repo and falls back to GITHUB_SHA or nogit outside git", () => {
    expect(resolveGitSha(REPO_ROOT)).toMatch(/^[0-9a-f]{7,}$/);

    const nonGitDir = mkdtempSync(join(tmpdir(), "dufs-webui-nogit-"));
    try {
      expect(resolveGitSha(nonGitDir, { GITHUB_SHA: "3f52943abcdef1234567890" })).toBe("3f52943");
      expect(resolveGitSha(nonGitDir, {})).toBe("nogit");
    } finally {
      rmSync(nonGitDir, { recursive: true, force: true });
    }
  });

  test("returns clean semver on exact v<ver> tag and dev suffix otherwise", () => {
    expect(
      formatBuildVersion("0.1.0", {
        epochSeconds: 1765422600,
        sha: "3f52943",
        exactTags: ["v0.1.0"],
      }),
    ).toBe("0.1.0");
    expect(
      formatBuildVersion("0.1.0", {
        epochSeconds: 1765422600,
        sha: "3f52943",
        exactTags: ["v0.2.0"],
      }),
    ).toBe("0.1.0-20251211.3f52943");

    const nonGitDir = mkdtempSync(join(tmpdir(), "dufs-webui-tag-"));
    try {
      expect(
        resolveExactGitTags(nonGitDir, { GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "v0.1.0" }),
      ).toEqual(["v0.1.0"]);
      expect(
        formatBuildVersion("0.1.0", {
          cwd: nonGitDir,
          env: { GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "v0.1.0" },
        }),
      ).toBe("0.1.0");
    } finally {
      rmSync(nonGitDir, { recursive: true, force: true });
    }
  });
});

describe("postbuild favicon and version placeholder enforcement", () => {
  test("rewrites hashed favicon assets to __ASSETS_PREFIX__assets/ and rejects unreplaced __APP_VERSION__", () => {
    const html = [
      '<!doctype html><html><head>',
      '<meta name="app-version" content="0.1.0-20251211.3f52943" />',
      '<link rel="icon" type="image/png" sizes="128x128" href="./assets/favicon-abc123.png" />',
      '<link rel="icon" type="image/x-icon" href="./assets/favicon-def456.ico" />',
      '<script type="module" crossorigin src="/assets/index-abc123.js"></script>',
      '</head><body><template id="index-data">__INDEX_DATA__</template></body></html>',
    ].join("");
    const out = rewriteDistHtml(html);
    expect(out).toContain('href="__ASSETS_PREFIX__assets/favicon-abc123.png"');
    expect(out).toContain('href="__ASSETS_PREFIX__assets/favicon-def456.ico"');

    const unreplacedVersion = html.replace("0.1.0-20251211.3f52943", "__APP_VERSION__");
    expect(() => rewriteDistHtml(unreplacedVersion)).toThrow();
  });
});
