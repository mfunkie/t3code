import type { Anchor, CanvasDetail, CanvasSummary } from "canvas-mcp/types";
import { DEFAULT_PORT } from "canvas-mcp/types";

import type { CanvasMutations, CommentAction } from "../shared/Workbench.tsx";

const SERVER_KEY = "t3-canvas:server";

export const serverUrl = () =>
  (localStorage.getItem(SERVER_KEY) ?? `http://127.0.0.1:${DEFAULT_PORT}`).replace(/\/+$/, "");

export const setServerUrl = (url: string) => {
  if (url.trim()) localStorage.setItem(SERVER_KEY, url.trim());
  else localStorage.removeItem(SERVER_KEY);
};

async function call<T>(path: string, init?: { method: string; body?: unknown }): Promise<T> {
  const res = await fetch(`${serverUrl()}${path}`, {
    method: init?.method ?? "GET",
    ...(init
      ? { headers: { "Content-Type": "application/json", "X-Canvas": "1" }, body: JSON.stringify(init.body ?? {}) }
      : {}),
  });
  if (!res.ok) throw new Error((await res.text()) || `Canvas server answered ${res.status}.`);
  return (await res.json()) as T;
}

export const listCanvases = () => call<ReadonlyArray<CanvasSummary>>("/api/canvases");
export const readCanvas = (id: string) => call<CanvasDetail>(`/api/canvases/${id}`);
export const frameUrl = (id: string, version: number) => `${serverUrl()}/c/${id}/${version}`;
export const markSent = (id: string, commentIds: ReadonlyArray<string>) =>
  call<CanvasDetail>(`/api/canvases/${id}/sent`, { method: "POST", body: { commentIds } });

export const mutationsFor = (id: string): CanvasMutations => ({
  add: async (version: number, anchor: Anchor | null, body: string) => {
    await call(`/api/canvases/${id}/comments`, { method: "POST", body: { version, anchor, body } });
    return readCanvas(id);
  },
  change: async (action: CommentAction, ids: ReadonlyArray<string>, body?: string) => {
    let detail: CanvasDetail | undefined;
    for (const commentId of ids) {
      detail =
        action === "delete"
          ? await call<CanvasDetail>(`/api/canvases/${id}/comments/${commentId}`, { method: "DELETE" })
          : await call<CanvasDetail>(`/api/canvases/${id}/comments/${commentId}`, {
              method: "PATCH",
              body: action === "edit" ? { body } : { status: action === "resolve" ? "resolved" : "open" },
            });
    }
    return detail ?? readCanvas(id);
  },
});

/** Server-sent change events; reconnects on its own. */
export function subscribe(onChange: (canvasId: string) => void, onStatus: (connected: boolean) => void) {
  let source: EventSource | undefined;
  let retry: number | undefined;
  let stopped = false;
  const open = () => {
    source = new EventSource(`${serverUrl()}/api/events`);
    source.onopen = () => onStatus(true);
    source.onmessage = (event) => {
      try {
        onChange((JSON.parse(event.data as string) as { canvasId: string }).canvasId);
      } catch {}
    };
    source.onerror = () => {
      onStatus(false);
      source?.close();
      if (!stopped) retry = window.setTimeout(open, 3000);
    };
  };
  open();
  return () => {
    stopped = true;
    window.clearTimeout(retry);
    source?.close();
  };
}
