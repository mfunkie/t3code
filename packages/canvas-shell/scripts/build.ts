/**
 * Builds the custom frontend folder: T3 Code's own web build, untouched, from the release tag
 * that matches the installed desktop app, plus the canvas pane injected into its index.html.
 *
 *   node scripts/build.ts [--tag v0.1.16] [--out <dir>] [--watch]
 */
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, stat, watch, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const paneDist = join(repo, "packages/canvas-ui/dist/pane");
const UPSTREAM = "https://github.com/pingdotgg/t3code.git";

const { values } = parseArgs({
  options: {
    tag: { type: "string" },
    out: { type: "string" },
    watch: { type: "boolean", default: false },
  },
});

const tag = (values.tag ?? (await readFile(join(repo, "t3code-version"), "utf8"))).trim();
if (!/^v\d+\.\d+\.\d+([-.][\w.]+)?$/.test(tag)) throw new Error(`Not a T3 Code release tag: ${tag}`);
const out = resolve(values.out ?? join(repo, "out/frontend"));
const checkout = join(repo, ".t3code", tag);

const exists = (path: string) => stat(path).then(() => true, () => false);
const run = (cmd: string, args: string[], cwd: string) => {
  console.log(`$ ${cmd} ${args.join(" ")}  (in ${cwd})`);
  execFileSync(cmd, args, { cwd, stdio: "inherit" });
};

async function stockBuild() {
  const dist = join(checkout, "apps/web/dist");
  if (await exists(join(dist, "index.html"))) return dist;
  if (!(await exists(checkout))) {
    await mkdir(join(repo, ".t3code"), { recursive: true });
    run("git", ["-c", "advice.detachedHead=false", "clone", "--depth", "1", "--branch", tag, UPSTREAM, checkout], repo);
  }
  try {
    run("vp", ["i"], checkout);
  } catch {
    throw new Error("Installing T3 Code's dependencies needs Vite+ (vp). Install it from https://viteplus.dev/guide/ and retry.");
  }
  // The checkout pins its own Vite+, which may be newer or older than the global one.
  run(join(checkout, "apps/web/node_modules/.bin/vp"), ["build"], join(checkout, "apps/web"));
  return dist;
}

async function buildPane(watchMode: boolean) {
  const args = ["--filter", "canvas-ui", "exec", "vite", "build", "--mode", "pane"];
  if (!watchMode) return run("pnpm", args, repo);
  const { spawn } = await import("node:child_process");
  spawn("pnpm", [...args, "--watch"], { cwd: repo, stdio: "inherit" });
}

async function injectPane() {
  await rm(join(out, "canvas-pane"), { recursive: true, force: true });
  await cp(paneDist, join(out, "canvas-pane"), { recursive: true });
  const stockIndex = await readFile(join(await stockBuild(), "index.html"), "utf8");
  if (!stockIndex.includes("</head>") || !stockIndex.includes("</body>")) {
    throw new Error("T3 Code's index.html changed shape; the pane can't be injected.");
  }
  const index = stockIndex
    .replace("</head>", `    <link rel="stylesheet" href="/canvas-pane/pane.css" />\n  </head>`)
    .replace("</body>", `    <script type="module" src="/canvas-pane/pane.js"></script>\n  </body>`);
  // The desktop app reloads when index.html changes, so it's written last.
  await writeFile(join(out, "index.html"), index);
}

const stock = await stockBuild();
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(stock, out, { recursive: true });

if (!values.watch) {
  await buildPane(false);
  await injectPane();
  console.log(`\nCustom frontend ready: ${out}\nIn T3 Code desktop: View → Use Custom Frontend…, pick that folder.`);
} else {
  await buildPane(false);
  await injectPane();
  await buildPane(true);
  console.log(`\nWatching the pane. Custom frontend folder: ${out}`);
  let timer: NodeJS.Timeout | undefined;
  for await (const _event of watch(paneDist)) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      injectPane().then(() => console.log("pane updated"), console.error);
    }, 150);
  }
}
