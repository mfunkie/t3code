import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// mcp-app: one self-contained HTML file served as the in-chat MCP App resource.
// pane: an ES module + CSS that the custom frontend injects next to the stock T3 Code app.
export default defineConfig(({ mode }) =>
  mode === "mcp-app"
    ? {
        plugins: [react(), viteSingleFile()],
        build: { outDir: "dist/mcp-app", emptyOutDir: true, rollupOptions: { input: "mcp-app.html" } },
      }
    : {
        plugins: [react()],
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        build: {
          outDir: "dist/pane",
          // Fixed file names; keeping the folder lets the shell's watcher follow rebuilds.
          emptyOutDir: false,
          cssCodeSplit: false,
          minify: true,
          lib: { entry: "src/pane/main.tsx", formats: ["es"], fileName: () => "pane.js", cssFileName: "pane" },
        },
      },
);
