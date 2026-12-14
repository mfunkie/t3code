import type { CanvasComment, CanvasMeta } from "canvas-mcp/types";

export const openComments = (comments: ReadonlyArray<CanvasComment>) =>
  comments.filter((c) => c.status === "open");

/** Comments the user hasn't sent to the chat yet. */
export const unsentComments = (comments: ReadonlyArray<CanvasComment>) =>
  openComments(comments).filter((c) => c.sentAt === undefined);

/** Pin numbers are stable per canvas: the order comments were written in. */
export const pinNumbers = (comments: ReadonlyArray<CanvasComment>) =>
  new Map(comments.map((c, i) => [c.id, i + 1]));

export function feedbackMessage(meta: CanvasMeta, version: number, comments: ReadonlyArray<CanvasComment>, all: ReadonlyArray<CanvasComment>) {
  const numbers = pinNumbers(all);
  const lines = comments.map((c) => {
    const where = c.anchor ? `[${c.anchor.text || c.anchor.selector}]` : "[whole canvas]";
    return `${numbers.get(c.id)}. ${where} ${c.body}`;
  });
  return [
    `Feedback on canvas "${meta.title}" (${meta.id}, v${version}):`,
    ...lines,
    "",
    "Revise it with canvas_update, then resolve what you addressed. canvas_read_comments has the exact element selectors.",
  ].join("\n");
}

export const relativeTime = (iso: string) => {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
};
