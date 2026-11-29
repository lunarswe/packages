/** The nitropack range this module was tested against: `>=2.13.5 <2.15`. */
export const SUPPORTED_RANGE = ">=2.13.5 <2.15";

/**
 * Whether `version` is a nitropack release inside {@link SUPPORTED_RANGE}.
 * Prereleases are out of range, so a beta never gets the Rolldown build.
 */
export function isSupportedNitropack(version: unknown): boolean {
  if (typeof version !== "string") return false;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) return false;
  const [major, minor, patch] = match.slice(1).map(Number) as [
    number,
    number,
    number,
  ];
  if (major !== 2) return false;
  if (minor === 13) return patch >= 5;
  return minor === 14;
}
