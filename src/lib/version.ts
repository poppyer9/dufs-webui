/**
 * Compile-time build version (`0.1.0-<date>.<sha>`), falling back to `"0.1.0-dev"` in unbundled unit tests.
 */
export const APP_VERSION: string =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.1.0-dev";
