import { copyFile, mkdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
const viewer = fileURLToPath(new URL("../../canvas-ui/dist/mcp-app/mcp-app.html", import.meta.url));

try {
  await stat(viewer);
} catch {
  console.error("Build canvas-ui first (pnpm build from the repo root does both).");
  process.exit(1);
}

await mkdir(`${root}/dist`, { recursive: true });
await build({
  entryPoints: [`${root}/src/server.ts`],
  outfile: `${root}/dist/server.js`,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "info",
});
await copyFile(viewer, `${root}/dist/mcp-app.html`);
console.log("canvas-mcp: dist/server.js + dist/mcp-app.html");
