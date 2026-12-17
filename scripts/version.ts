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

export interface BuildVersionOptions {
  epochSeconds?: number;
  sha?: string;
  cwd?: string;
}

/**
 * Format a build version as `<major>.<minor>.<patch>-<YYYYMMDD>.<sha>` from a base semver string.
 */
export function formatBuildVersion(
  baseVersion: string,
  options: BuildVersionOptions = {},
): string {
  const match = /^(\d+\.\d+\.\d+)(?:[-+].*)?$/.exec(baseVersion.trim());
  if (!match) {
    throw new Error(`Invalid base version: ${baseVersion}`);
  }
  const epochSeconds = options.epochSeconds ?? resolveBuildEpoch();
  const date = formatBuildDate(epochSeconds);
  const sha = (options.sha ?? resolveGitSha(options.cwd)).trim().toLowerCase();
  if (!/^[0-9a-z-]+$/.test(sha)) {
    throw new Error(`Invalid build sha: ${sha}`);
  }
  return `${match[1]}-${date}.${sha}`;
}
