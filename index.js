import { fileURLToPath } from "node:url";

/** Absolute path to the prebuilt `dufs-webui` static assets directory (`dist/`). */
export const assetsDir = fileURLToPath(new URL("./dist", import.meta.url));

export default assetsDir;
