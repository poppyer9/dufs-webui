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
 * Format a build version as `<major>.<minor>.<epochSeconds>` from a base semver string.
 */
export function formatBuildVersion(baseVersion: string, epochSeconds: number = resolveBuildEpoch()): string {
  const match = /^(\d+)\.(\d+)(?:\.\d+)?(?:[-+].*)?$/.exec(baseVersion.trim());
  if (!match) {
    throw new Error(`Invalid base version: ${baseVersion}`);
  }
  if (!Number.isFinite(epochSeconds) || epochSeconds < 0) {
    throw new Error(`Invalid build epoch seconds: ${epochSeconds}`);
  }
  return `${match[1]}.${match[2]}.${Math.floor(epochSeconds)}`;
}
