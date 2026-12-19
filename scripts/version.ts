import { execFileSync } from "node:child_process";

/**
 * Resolve the Unix epoch timestamp (in whole seconds) for a build.
 * Honors `SOURCE_DATE_EPOCH` when set for reproducible builds.
 */
export function resolveBuildEpoch(
  env: Record<string, string | undefined> = process.env,
  nowMs: number = Date.now(),
): number {
  const raw = env.SOURCE_DATE_EPOCH?.trim();
  if (raw) {
    if (!/^\d+$/.test(raw)) {
      throw new Error(`Invalid SOURCE_DATE_EPOCH: ${raw}`);
    }
    return Number(raw);
  }
  return Math.floor(nowMs / 1000);
}

/**
 * Format a UTC `YYYYMMDD` date stamp from Unix epoch seconds.
 */
export function formatBuildDate(epochSeconds: number = resolveBuildEpoch()): string {
  if (!Number.isFinite(epochSeconds) || epochSeconds < 0) {
    throw new Error(`Invalid build epoch seconds: ${epochSeconds}`);
  }
  return new Date(Math.floor(epochSeconds) * 1000).toISOString().slice(0, 10).replaceAll("-", "");
}

/**
 * Resolve the short Git commit SHA for the build, falling back to `GITHUB_SHA` or `"nogit"`.
 */
export function resolveGitSha(
  cwd: string = process.cwd(),
  env: Record<string, string | undefined> = process.env,
): string {
  try {
    const sha = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (/^[0-9a-f]{7,}$/i.test(sha)) {
      return sha.toLowerCase();
    }
  } catch {
    // Fall back when building outside a git checkout
  }
  const envSha = env.GITHUB_SHA?.trim();
  if (envSha && /^[0-9a-f]{7,}$/i.test(envSha)) {
    return envSha.slice(0, 7).toLowerCase();
  }
  return "nogit";
}

/**
 * Resolve exact Git tags pointing at `HEAD`, falling back to `GITHUB_REF_NAME` when building a tag in CI.
 */
export function resolveExactGitTags(
  cwd: string = process.cwd(),
  env: Record<string, string | undefined> = process.env,
): string[] {
  const tags = new Set<string>();
  try {
    const out = execFileSync("git", ["tag", "--points-at", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (out) {
      for (const line of out.split(/\r?\n/)) {
        const tag = line.trim();
        if (tag) tags.add(tag);
      }
    }
  } catch {
    // Ignore when building outside a git checkout
  }
  if (env.GITHUB_REF_TYPE === "tag") {
    const refName = env.GITHUB_REF_NAME?.trim();
    if (refName) tags.add(refName);
  }
  return [...tags];
}

export interface BuildVersionOptions {
  epochSeconds?: number;
  sha?: string;
  cwd?: string;
  exactTags?: string[];
  env?: Record<string, string | undefined>;
}

/**
 * Format a build version from a base semver string:
 * - Exact release tag (`v<major>.<minor>.<patch>` on `HEAD`): `<major>.<minor>.<patch>`
 * - Dev build: `<major>.<minor>.<patch>-<YYYYMMDD>.<sha>`
 */
export function formatBuildVersion(
  baseVersion: string,
  options: BuildVersionOptions = {},
): string {
  const match = /^(\d+\.\d+\.\d+)(?:[-+].*)?$/.exec(baseVersion.trim());
  if (!match) {
    throw new Error(`Invalid base version: ${baseVersion}`);
  }
  const cleanBase = match[1];
  const exactTags =
    options.exactTags ??
    (options.sha !== undefined ? [] : resolveExactGitTags(options.cwd, options.env));
  if (exactTags.includes(`v${cleanBase}`)) {
    return cleanBase;
  }

  const epochSeconds = options.epochSeconds ?? resolveBuildEpoch(options.env);
  const date = formatBuildDate(epochSeconds);
  const sha = (options.sha ?? resolveGitSha(options.cwd, options.env)).trim().toLowerCase();
  if (!/^[0-9a-z-]+$/.test(sha)) {
    throw new Error(`Invalid build sha: ${sha}`);
  }
  return `${cleanBase}-${date}.${sha}`;
}
