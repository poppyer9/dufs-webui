/**
 * Compile-time build version (`0.1.<epoch>`), falling back to `"0.1.dev"` in unbundled unit tests.
 */
export const APP_VERSION: string =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.1.dev";
