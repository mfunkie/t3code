import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import type {
  Anchor,
  CanvasComment,
  CanvasDetail,
  CanvasMeta,
  CanvasSummary,
  CommentStatus,
} from "./types.ts";

export const canvasHome = () => process.env.CANVAS_HOME ?? join(homedir(), ".t3-canvas");

const canvasesDir = () => join(canvasHome(), "canvases");
const dirOf = (id: string) => join(canvasesDir(), id);
const ID = /^[a-z0-9]{6,32}$/;

export class CanvasNotFound extends Error {
  constructor(readonly canvasId: string) {
    super(`No canvas with id ${canvasId}.`);
  }
}

const newId = (prefix: string) => `${prefix}${randomBytes(5).toString("hex")}`;
const now = () => new Date().toISOString();

// Several MCP processes (one per agent session) share this folder, so writes go through a rename.
async function writeAtomic(path: string, data: string) {
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString("hex")}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function readMeta(id: string): Promise<CanvasMeta> {
  if (!ID.test(id)) throw new CanvasNotFound(id);
  const meta = await readJson<CanvasMeta>(join(dirOf(id), "meta.json"));
  if (!meta) throw new CanvasNotFound(id);
  return meta;
}

export async function readComments(id: string): Promise<ReadonlyArray<CanvasComment>> {
  return (await readJson<CanvasComment[]>(join(dirOf(id), "comments.json"))) ?? [];
}

export async function readDetail(id: string): Promise<CanvasDetail> {
  const [meta, comments] = await Promise.all([readMeta(id), readComments(id)]);
  return { meta, comments };
}

export async function readHtml(id: string, version?: number): Promise<{ html: string; version: number }> {
  const meta = await readMeta(id);
  const latest = meta.versions.at(-1)!.n;
  const n = version ?? latest;
  if (!meta.versions.some((v) => v.n === n)) throw new CanvasNotFound(`${id} v${n}`);
  return { html: await readFile(join(dirOf(id), `v${n}.html`), "utf8"), version: n };
}

export async function listCanvases(): Promise<ReadonlyArray<CanvasSummary>> {
  await mkdir(canvasesDir(), { recursive: true });
  const ids = (await readdir(canvasesDir())).filter((name) => ID.test(name));
  const all = await Promise.all(
    ids.map(async (id) => {
      try {
        const { meta, comments } = await readDetail(id);
        return { ...meta, openComments: comments.filter((c) => c.status === "open").length };
      } catch {
        return undefined;
      }
    }),
  );
  return all
    .filter((c): c is CanvasSummary => c !== undefined)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function createCanvas(input: {
  title: string;
  html: string;
  threadId: string | null;
}): Promise<CanvasMeta> {
  const id = newId("cv");
  const at = now();
  const meta: CanvasMeta = {
    id,
    title: input.title,
    threadId: input.threadId,
    versions: [{ n: 1, createdAt: at }],
    createdAt: at,
    updatedAt: at,
  };
  await mkdir(dirOf(id), { recursive: true });
  await writeFile(join(dirOf(id), "v1.html"), input.html);
  await writeAtomic(join(dirOf(id), "comments.json"), "[]");
  await writeAtomic(join(dirOf(id), "meta.json"), JSON.stringify(meta, null, 2));
  return meta;
}

export async function addVersion(input: {
  id: string;
  html: string;
  note?: string;
  title?: string;
}): Promise<CanvasMeta> {
  const meta = await readMeta(input.id);
  const n = meta.versions.at(-1)!.n + 1;
  const at = now();
  await writeFile(join(dirOf(input.id), `v${n}.html`), input.html);
  const next: CanvasMeta = {
    ...meta,
    title: input.title ?? meta.title,
    versions: [...meta.versions, { n, createdAt: at, ...(input.note ? { note: input.note } : {}) }],
    updatedAt: at,
  };
  await writeAtomic(join(dirOf(input.id), "meta.json"), JSON.stringify(next, null, 2));
  return next;
}

async function touch(id: string) {
  const meta = await readMeta(id);
  await writeAtomic(
    join(dirOf(id), "meta.json"),
    JSON.stringify({ ...meta, updatedAt: now() }, null, 2),
  );
}

async function updateComments(
  id: string,
  change: (comments: CanvasComment[]) => CanvasComment[],
): Promise<ReadonlyArray<CanvasComment>> {
  await readMeta(id);
  const next = change([...(await readComments(id))]);
  await writeAtomic(join(dirOf(id), "comments.json"), JSON.stringify(next, null, 2));
  await touch(id);
  return next;
}

export async function addComment(input: {
  canvasId: string;
  version: number;
  anchor: Anchor | null;
  body: string;
}): Promise<CanvasComment> {
  const comment: CanvasComment = {
    id: newId("cm"),
    canvasId: input.canvasId,
    version: input.version,
    anchor: input.anchor,
    body: input.body.trim(),
    status: "open",
    createdAt: now(),
  };
  await updateComments(input.canvasId, (comments) => [...comments, comment]);
  return comment;
}

export function patchComment(
  canvasId: string,
  commentId: string,
  patch: { body?: string; status?: CommentStatus; resolution?: string },
) {
  return updateComments(canvasId, (comments) =>
    comments.map((c) => {
      if (c.id !== commentId) return c;
      const { resolvedAt: _r, resolution: _s, ...rest } = c;
      const next = { ...rest, ...(patch.body === undefined ? {} : { body: patch.body.trim() }) };
      const status = patch.status ?? c.status;
      return status === "resolved"
        ? {
            ...next,
            status,
            resolvedAt: c.resolvedAt ?? now(),
            ...((patch.resolution ?? c.resolution) ? { resolution: patch.resolution ?? c.resolution } : {}),
          }
        : { ...next, status };
    }),
  );
}

export function deleteComment(canvasId: string, commentId: string) {
  return updateComments(canvasId, (comments) => comments.filter((c) => c.id !== commentId));
}

export function markSent(canvasId: string, commentIds: ReadonlyArray<string>) {
  const at = now();
  return updateComments(canvasId, (comments) =>
    comments.map((c) => (commentIds.includes(c.id) ? { ...c, sentAt: at } : c)),
  );
}
