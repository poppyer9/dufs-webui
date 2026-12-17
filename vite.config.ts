import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import pkg from "./package.json" with { type: "json" };
import { formatBuildVersion } from "./scripts/version.ts";

const buildVersion = formatBuildVersion(pkg.version, { cwd: import.meta.dirname });

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    {
      name: "dufs-webui-version",
      transformIndexHtml(html) {
        return html.replaceAll("__APP_VERSION__", buildVersion);
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(buildVersion),
  },
  base: "./",
  build: {
    outDir: mode === "demo" ? "dist-demo" : "dist",
    emptyOutDir: true,
    assetsDir: "assets",
  },
}));
