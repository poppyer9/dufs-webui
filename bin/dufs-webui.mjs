#!/usr/bin/env node
import { spawn } from "node:child_process";
import { assetsDir } from "../index.js";

const args = process.argv.slice(2);

if (args.includes("--assets-dir")) {
  process.stdout.write(`${assetsDir}\n`);
  process.exit(0);
}

if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(
    [
      "Usage:",
      "  dufs-webui [dufs-args...]   Launch `dufs --assets <dist> [dufs-args...]`",
      "  dufs-webui --assets-dir     Print the absolute path to the prebuilt assets directory",
      "",
      "Example:",
      "  dufs-webui /path/to/serve -A",
      '  dufs /path/to/serve -A --assets "$(dufs-webui --assets-dir)"',
      "",
    ].join("\n"),
  );
  process.exit(0);
}

const dufsBin = process.env.DUFS_BIN || "dufs";
const child = spawn(dufsBin, ["--assets", assetsDir, ...args], {
  stdio: "inherit",
});

child.on("error", (err) => {
  if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
    process.stderr.write(
      `dufs-webui: could not find \`${dufsBin}\` in PATH. Install dufs (>= 0.47) or set DUFS_BIN.\n`,
    );
    process.exit(127);
  }
  process.stderr.write(`dufs-webui: failed to launch ${dufsBin}: ${err.message}\n`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
