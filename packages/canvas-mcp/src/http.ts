import { watch } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";

import { withFrameScript } from "./frameScript.ts";
import * as store from "./store.ts";
import { DEFAULT_PORT, type Anchor, type CommentStatus } from "./types.ts";

const log = (...args: unknown[]) => console.error("[canvas-http]", ...args);

// The pane runs at t3code://app in the desktop app, or on localhost while developing.
const allowedOrigin = (origin: string | undefined) =>
  origin !== undefined &&
  (origin === "t3code://app" || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin));

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json",
    ...headers,
  });
  res.end(text);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) throw new Error("Body too large.");
    chunks.push(chunk as Buffer);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  if (typeof parsed !== "object" || parsed === null) throw new Error("Expected a JSON object.");
  return parsed as Record<string, unknown>;
}

const isAnchor = (v: unknown): v is Anchor =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as Anchor).selector === "string" &&
  typeof (v as Anchor).text === "string" &&
  typeof (v as Anchor).x === "number" &&
  typeof (v as Anchor).y === "number";

const subscribers = new Set<ServerResponse>();

function broadcast(canvasId: string) {
  for (const res of subscribers) res.write(`data: ${JSON.stringify({ canvasId })}\n\n`);
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://canvas.local");
  const parts = url.pathname.split("/").filter(Boolean);
  const method = req.method ?? "GET";
  const origin = req.headers.origin;

  const cors: Record<string, string> = allowedOrigin(origin)
    ? {
        "Access-Control-Allow-Origin": origin!,
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE",
        "Access-Control-Allow-Headers": "Content-Type, X-Canvas",
        Vary: "Origin",
      }
    : {};
  if (method === "OPTIONS") return send(res, 204, "", cors);

  // Canvas pages are framed by the pane; the pin script inside them talks to it with postMessage.
  if (method === "GET" && parts[0] === "c" && parts.length === 3) {
    const { html } = await store.readHtml(parts[1]!, Number(parts[2]));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(withFrameScript(html));
  }

  if (parts[0] !== "api") return send(res, 404, "Not found.");
  // Writes need the custom header, so a page on another origin can't post without a preflight.
  if (method !== "GET" && (!allowedOrigin(origin) || req.headers["x-canvas"] !== "1")) {
    return send(res, 403, "Forbidden.", cors);
  }

  const [, resource, id, sub, subId] = parts;

  if (method === "GET" && resource === "health") return send(res, 200, { ok: true }, cors);

  if (method === "GET" && resource === "events") {
    res.writeHead(200, {
      ...cors,
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    res.write(": hi\n\n");
    subscribers.add(res);
    req.on("close", () => subscribers.delete(res));
    return;
  }

  if (resource === "canvases") {
    if (method === "GET" && id === undefined) return send(res, 200, await store.listCanvases(), cors);
    if (method === "GET" && id && sub === undefined) return send(res, 200, await store.readDetail(id), cors);

    if (method === "POST" && id && sub === "comments" && subId === undefined) {
      const body = await readBody(req);
      if (typeof body.body !== "string" || body.body.trim() === "") return send(res, 400, "Empty comment.", cors);
      const comment = await store.addComment({
        canvasId: id,
        version: Number(body.version),
        anchor: isAnchor(body.anchor) ? body.anchor : null,
        body: body.body,
      });
      return send(res, 201, comment, cors);
    }
    if (method === "PATCH" && id && sub === "comments" && subId) {
      const body = await readBody(req);
      const status = body.status === "open" || body.status === "resolved" ? (body.status as CommentStatus) : undefined;
      await store.patchComment(id, subId, {
        ...(typeof body.body === "string" ? { body: body.body } : {}),
        ...(status ? { status } : {}),
      });
      return send(res, 200, await store.readDetail(id), cors);
    }
    if (method === "DELETE" && id && sub === "comments" && subId) {
      await store.deleteComment(id, subId);
      return send(res, 200, await store.readDetail(id), cors);
    }
    if (method === "POST" && id && sub === "sent") {
      const body = await readBody(req);
      const ids = Array.isArray(body.commentIds) ? body.commentIds.filter((v) => typeof v === "string") : [];
      await store.markSent(id, ids);
      return send(res, 200, await store.readDetail(id), cors);
    }
  }
  return send(res, 404, "Not found.", cors);
}

/**
 * Every agent session starts its own MCP process, and they all share one store. The first one
 * to bind the port serves it; the rest retry so the pane keeps working when that one exits.
 */
export async function startHttp(port = Number(process.env.CANVAS_PORT ?? DEFAULT_PORT)) {
  const dir = join(store.canvasHome(), "canvases");
  await mkdir(dir, { recursive: true });

  const server = createServer((req, res) => {
    route(req, res).catch((error: unknown) => {
      const notFound = error instanceof store.CanvasNotFound;
      if (!notFound) log(error);
      if (!res.headersSent) send(res, notFound ? 404 : 400, error instanceof Error ? error.message : "Failed.");
      else res.end();
    });
  });

  let pending = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  const watcher = () =>
    watch(dir, { recursive: true }, (_event, file) => {
      if (!file || file.endsWith(".tmp")) return;
      const canvasId = file.split(/[\\/]/)[0];
      if (canvasId) pending.add(canvasId);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const ids = pending;
        pending = new Set();
        for (const id of ids) broadcast(id);
      }, 50);
    });

  const tryListen = () => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EADDRINUSE") return log(error);
      setTimeout(tryListen, 5000).unref();
    });
    server.listen(port, "127.0.0.1", () => {
      log(`serving on http://127.0.0.1:${port}`);
      watcher();
    });
  };
  tryListen();
  return server;
}
