#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { withFrameScript } from "./frameScript.ts";
import { startHttp } from "./http.ts";
import * as store from "./store.ts";
import type { CanvasComment, CanvasMeta } from "./types.ts";

const VIEWER_URI = "ui://canvas/viewer.html";
const MCP_APP_MIME = "text/html;profile=mcp-app";
const MAX_HTML = 2 * 1024 * 1024;
// Canvas pages render inside the viewer's frame, so the CDNs they commonly use are allowed there.
const CDN_ORIGINS = [
  "https://cdn.jsdelivr.net",
  "https://unpkg.com",
  "https://esm.sh",
  "https://cdnjs.cloudflare.com",
  "https://cdn.tailwindcss.com",
  "https://fonts.googleapis.com",
  "https://fonts.gstatic.com",
  "https://images.unsplash.com",
];

const threadId = process.env.T3CODE_THREAD_ID?.trim() || null;

const server = new McpServer({ name: "canvas", version: "0.1.0" });

const text = (value: string) => ({ type: "text" as const, text: value });

async function loadHtml(input: { html?: string | undefined; path?: string | undefined }) {
  if (input.html !== undefined && input.path !== undefined) throw new Error("Pass html or path, not both.");
  if (input.path !== undefined) {
    if (!isAbsolute(input.path)) throw new Error("path must be absolute.");
    const html = await readFile(input.path, "utf8");
    if (html.length > MAX_HTML) throw new Error("The page is over 2 MB.");
    return html;
  }
  if (input.html === undefined || input.html.trim() === "") throw new Error("Pass html or path.");
  return input.html;
}

const describeComment = (c: CanvasComment, n: number) => {
  const where = c.anchor ? `[${c.anchor.selector}${c.anchor.text ? ` "${c.anchor.text}"` : ""}]` : "[whole canvas]";
  const state = c.status === "resolved" ? ` (resolved${c.resolution ? `: ${c.resolution}` : ""})` : "";
  return `${n}. ${c.id} on v${c.version} ${where}${state}\n   ${c.body.replace(/\n/g, "\n   ")}`;
};

const published = (meta: CanvasMeta, carried: number) => {
  const version = meta.versions.at(-1)!.n;
  return {
    content: [
      text(
        `Canvas "${meta.title}" (${meta.id}) is at v${version} and open for the user to view and comment on.` +
          (carried > 0 ? ` ${carried} open comment(s) carried over from earlier versions.` : "") +
          " Don't restate the page. When the user sends comments, revise with canvas_update and resolve the ones you addressed with canvas_resolve_comments.",
      ),
    ],
    structuredContent: { canvasId: meta.id, version, title: meta.title },
  };
};

const htmlInput = {
  html: z.string().max(MAX_HTML).optional().describe("A full, self-contained HTML document."),
  path: z.string().optional().describe("Absolute path to an HTML file, instead of html."),
};

const uiMeta = { ui: { resourceUri: VIEWER_URI }, "ui/resourceUri": VIEWER_URI };
const appOnly = { ui: { resourceUri: VIEWER_URI, visibility: ["app"] } };

server.registerTool(
  "canvas_publish",
  {
    title: "Publish canvas",
    description:
      "Publish an HTML page (design, mockup, diagram, prototype) as a canvas the user can view beside the chat and pin comments on. Self-contained: inline <style> and <script>; remote URLs load as-is. Use canvas_update for later revisions of the same design instead of publishing again.",
    inputSchema: { title: z.string().min(1).max(120), ...htmlInput },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: uiMeta,
  },
  async ({ title, html, path }) => {
    const meta = await store.createCanvas({ title, html: await loadHtml({ html, path }), threadId });
    return published(meta, 0);
  },
);

server.registerTool(
  "canvas_update",
  {
    title: "Update canvas",
    description:
      "Publish a new version of an existing canvas, usually after the user's comments. Open comments carry over to the new version.",
    inputSchema: {
      canvasId: z.string(),
      ...htmlInput,
      note: z.string().max(500).optional().describe("What changed, shown in the version list."),
      title: z.string().min(1).max(120).optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: uiMeta,
  },
  async ({ canvasId, html, path, note, title }) => {
    const meta = await store.addVersion({
      id: canvasId,
      html: await loadHtml({ html, path }),
      ...(note ? { note } : {}),
      ...(title ? { title } : {}),
    });
    const open = (await store.readComments(canvasId)).filter((c) => c.status === "open").length;
    return published(meta, open);
  },
);

server.registerTool(
  "canvas_list",
  {
    title: "List canvases",
    description: "List canvases, newest first, with their open comment counts.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () => {
    const all = await store.listCanvases();
    const mine = threadId ? all.filter((c) => c.threadId === threadId) : all;
    const lines = (mine.length > 0 ? mine : all)
      .slice(0, 50)
      .map((c) => `${c.id}  v${c.versions.at(-1)!.n}  ${c.openComments} open  ${c.title}`);
    return { content: [text(lines.length ? lines.join("\n") : "No canvases yet.")] };
  },
);

server.registerTool(
  "canvas_read_comments",
  {
    title: "Read canvas comments",
    description:
      "Read the user's pinned comments on a canvas. Each names the element it is pinned to as a CSS selector plus its text.",
    inputSchema: {
      canvasId: z.string(),
      includeResolved: z.boolean().optional(),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ canvasId, includeResolved }) => {
    const { meta, comments } = await store.readDetail(canvasId);
    const shown = comments.filter((c) => includeResolved || c.status === "open");
    const head = `Canvas "${meta.title}" (${meta.id}), latest v${meta.versions.at(-1)!.n}. ${shown.length} comment(s).`;
    return { content: [text([head, ...shown.map((c, i) => describeComment(c, i + 1))].join("\n"))] };
  },
);

server.registerTool(
  "canvas_resolve_comments",
  {
    title: "Resolve canvas comments",
    description: "Mark comments you addressed as resolved, with an optional short note for the user.",
    inputSchema: {
      canvasId: z.string(),
      commentIds: z.array(z.string()).min(1),
      note: z.string().max(500).optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async ({ canvasId, commentIds, note }) => {
    for (const id of commentIds) {
      await store.patchComment(canvasId, id, { status: "resolved", ...(note ? { resolution: note } : {}) });
    }
    return { content: [text(`Resolved ${commentIds.length} comment(s).`)] };
  },
);

// The tools below are for the in-chat viewer. They only touch this server's comment store,
// never the workspace, so they're marked read-only to spare the user a confirm on every pin.
server.registerTool(
  "canvas_get",
  {
    title: "Load canvas",
    description: "Viewer only: a canvas version's page and its comments.",
    inputSchema: { canvasId: z.string(), version: z.number().int().optional() },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: appOnly,
  },
  async ({ canvasId, version }) => {
    const [{ html, version: n }, detail] = await Promise.all([
      store.readHtml(canvasId, version),
      store.readDetail(canvasId),
    ]);
    return {
      content: [text(`Loaded ${canvasId} v${n}.`)],
      structuredContent: { version: n, html: withFrameScript(html), ...detail },
    };
  },
);

server.registerTool(
  "canvas_comment",
  {
    title: "Edit canvas comments",
    description: "Viewer only: add, edit, resolve, reopen, delete or mark sent the user's comments.",
    inputSchema: {
      canvasId: z.string(),
      action: z.enum(["add", "edit", "resolve", "reopen", "delete", "sent"]),
      version: z.number().int().optional(),
      commentIds: z.array(z.string()).optional(),
      body: z.string().max(4000).optional(),
      anchor: z
        .object({ selector: z.string(), text: z.string(), x: z.number(), y: z.number() })
        .nullable()
        .optional(),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: appOnly,
  },
  async ({ canvasId, action, version, commentIds = [], body, anchor }) => {
    if (action === "add") {
      if (!body?.trim() || version === undefined) throw new Error("add needs body and version.");
      await store.addComment({ canvasId, version, anchor: anchor ?? null, body });
    } else if (action === "sent") {
      await store.markSent(canvasId, commentIds);
    } else {
      for (const id of commentIds) {
        if (action === "delete") await store.deleteComment(canvasId, id);
        else if (action === "edit") await store.patchComment(canvasId, id, { body: body ?? "" });
        else await store.patchComment(canvasId, id, { status: action === "resolve" ? "resolved" : "open" });
      }
    }
    return { content: [text("Saved.")], structuredContent: { ...(await store.readDetail(canvasId)) } };
  },
);

server.registerResource(
  "canvas-viewer",
  VIEWER_URI,
  { title: "Canvas viewer", mimeType: MCP_APP_MIME },
  async () => ({
    contents: [
      {
        uri: VIEWER_URI,
        mimeType: MCP_APP_MIME,
        text: await readFile(new URL("./mcp-app.html", import.meta.url), "utf8"),
        _meta: { ui: { prefersBorder: true, csp: { resourceDomains: CDN_ORIGINS, connectDomains: CDN_ORIGINS } } },
      },
    ],
  }),
);

await startHttp();
await server.connect(new StdioServerTransport());
