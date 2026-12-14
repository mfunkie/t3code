import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import type { CanvasComment, CanvasDetail, CanvasSummary } from "canvas-mcp/types";

import { feedbackMessage, relativeTime } from "../shared/format.ts";
import { Workbench } from "../shared/Workbench.tsx";
import * as api from "./api.ts";
import { openPromptLink, readThreadRoute, type ThreadRoute } from "./location.ts";

const OPEN_KEY = "t3-canvas:open";
const WIDTH_KEY = "t3-canvas:width";
const PROMPT_LIMIT = 8000;
const MIN_WIDTH = 320;

const clampWidth = (w: number) => Math.round(Math.min(Math.max(w, MIN_WIDTH), window.innerWidth - 360));

function setLayout(open: boolean, width: number) {
  const html = document.documentElement;
  html.toggleAttribute("data-canvas-pane", open);
  html.style.setProperty("--canvas-pane-width", `${width}px`);
}

/** Mirrors the stock app's dark mode, which it sets as a class on <html>. */
function useDarkClass() {
  return useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      return () => observer.disconnect();
    },
    () => document.documentElement.classList.contains("dark"),
  );
}

export function Pane(props: { route: ThreadRoute | null }) {
  const { route } = props;
  const dark = useDarkClass();
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) === "1");
  const [width, setWidth] = useState(() => clampWidth(Number(localStorage.getItem(WIDTH_KEY)) || 520));
  const [canvases, setCanvases] = useState<ReadonlyArray<CanvasSummary> | null>(null);
  const [connected, setConnected] = useState(true);
  const [canvasId, setCanvasId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CanvasDetail | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingServer, setEditingServer] = useState(false);

  const forThread = (list: ReadonlyArray<CanvasSummary>) => {
    const mine = route ? list.filter((c) => c.threadId === route.threadId) : [];
    return mine.length > 0 ? mine : list.filter((c) => c.threadId === null || !route);
  };
  const shown = canvases ? forThread(canvases) : [];
  const others = canvases ? canvases.filter((c) => !shown.includes(c)) : [];

  // Layout lives on <html> so the stock app's root shrinks to make room.
  useEffect(() => {
    setLayout(open, width);
    localStorage.setItem(OPEN_KEY, open ? "1" : "0");
    localStorage.setItem(WIDTH_KEY, String(width));
  }, [open, width]);

  const latestRef = useRef({ canvasId, route, version, detail });
  latestRef.current = { canvasId, route, version, detail };

  // Subscribes to the canvas server; a publish in this thread opens the pane on that canvas.
  useEffect(() => {
    let alive = true;
    const refreshList = () =>
      api
        .listCanvases()
        .then((list) => alive && (setCanvases(list), setConnected(true)))
        .catch(() => alive && setConnected(false));
    void refreshList();
    const stop = api.subscribe(
      async (changedId) => {
        const before = latestRef.current;
        const list = await api.listCanvases().catch(() => null);
        if (!alive || !list) return;
        setCanvases(list);
        const changed = list.find((c) => c.id === changedId);
        if (!changed) return;
        if (changedId === before.canvasId) {
          const next = await api.readCanvas(changedId);
          if (!alive) return;
          const prevLatest = before.detail?.meta.versions.at(-1)?.n;
          setDetail(next);
          // Follow new versions while looking at the latest one.
          if (before.version === prevLatest) setVersion(next.meta.versions.at(-1)!.n);
          return;
        }
        const ours = before.route ? changed.threadId === before.route.threadId : changed.threadId === null;
        const isNew = Date.now() - Date.parse(changed.versions.at(-1)!.createdAt) < 15_000;
        if (ours && isNew) {
          setCanvasId(changedId);
          setOpen(true);
        }
      },
      (ok) => {
        setConnected(ok);
        if (ok) void refreshList();
      },
    );
    return () => {
      alive = false;
      stop();
    };
  }, []);

  // Picks the newest canvas for the thread when the thread changes or the chosen one is gone.
  const threadKey = route?.threadId ?? "";
  const lastThread = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!canvases) return;
    const threadChanged = lastThread.current !== threadKey;
    lastThread.current = threadKey;
    if (threadChanged || !canvases.some((c) => c.id === canvasId)) setCanvasId(forThread(canvases)[0]?.id ?? null);
  }, [threadKey, canvases]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    setDetail(null);
    setVersion(null);
    if (!canvasId) return;
    let alive = true;
    api
      .readCanvas(canvasId)
      .then((d) => {
        if (!alive) return;
        setDetail(d);
        setVersion(d.meta.versions.at(-1)!.n);
      })
      .catch((e: unknown) => alive && setNotice(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [canvasId]);

  const send = async (comments: ReadonlyArray<CanvasComment>) => {
    if (!detail || version === null) return;
    let text = feedbackMessage(detail.meta, version, comments, detail.comments);
    if (text.length > PROMPT_LIMIT) {
      text = `${text.slice(0, PROMPT_LIMIT - 120)}\n…\nThe rest is in canvas_read_comments for ${detail.meta.id}.`;
    }
    if (route) {
      openPromptLink(route, text);
      setNotice("Added to the chat composer. Review it and press Enter.");
    } else {
      await navigator.clipboard.writeText(text);
      setNotice("Copied. Open a thread and paste it into the composer.");
    }
    setDetail(await api.markSent(detail.meta.id, comments.map((c) => c.id)));
  };

  const startResize = (event: ReactPointerEvent) => {
    event.preventDefault();
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    document.documentElement.setAttribute("data-canvas-resizing", "");
    const move = (e: PointerEvent) => setWidth(clampWidth(window.innerWidth - e.clientX));
    const up = () => {
      document.documentElement.removeAttribute("data-canvas-resizing");
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };

  const rootClass = `cv-root cv-pane ${dark ? "cv-dark" : ""}`;

  if (!open) {
    const count = shown.length;
    if (count === 0 && connected) return null;
    return (
      <button type="button" className={`${rootClass} cv-tab`} onClick={() => setOpen(true)} title="Open canvas pane">
        Canvas{count > 1 ? ` · ${count}` : ""}
        {!connected ? " · offline" : ""}
      </button>
    );
  }

  const picker = (
    <select
      className="cv-select cv-picker"
      aria-label="Canvas"
      value={canvasId ?? ""}
      onChange={(e) => setCanvasId(e.target.value || null)}
    >
      {canvasId === null ? <option value="">No canvas</option> : null}
      {shown.length > 0 ? (
        <optgroup label={route ? "This thread" : "Recent"}>
          {shown.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title} · {relativeTime(c.updatedAt)}
            </option>
          ))}
        </optgroup>
      ) : null}
      {others.length > 0 ? (
        <optgroup label="Other threads">
          {others.slice(0, 30).map((c) => (
            <option key={c.id} value={c.id}>
              {c.title} · {relativeTime(c.updatedAt)}
            </option>
          ))}
        </optgroup>
      ) : null}
    </select>
  );

  const close = (
    <button type="button" className="cv-icon" title="Close canvas pane" onClick={() => setOpen(false)}>
      ✕
    </button>
  );

  return (
    <div className={rootClass}>
      <div className="cv-resize" onPointerDown={startResize} role="separator" aria-orientation="vertical" />
      {!connected || editingServer ? (
        <div className="cv-offline">
          <div className="cv-toolbar">
            <span className="cv-title">Canvas</span>
            <span className="cv-spacer" />
            {close}
          </div>
          <div className="cv-offline-body">
            <p>{connected ? "Canvas server address" : `Can't reach the canvas server at ${api.serverUrl()}.`}</p>
            {!connected ? (
              <p className="cv-hint">
                It starts with any agent session that has the canvas MCP server. Start a thread, or run{" "}
                <code>node packages/canvas-mcp/dist/server.js</code>.
              </p>
            ) : null}
            <form
              className="cv-row"
              onSubmit={(e) => {
                e.preventDefault();
                api.setServerUrl(new FormData(e.currentTarget).get("url") as string);
                location.reload();
              }}
            >
              <input name="url" className="cv-select cv-input" defaultValue={api.serverUrl()} />
              <button className="cv-btn" type="submit">
                Save
              </button>
              {editingServer ? (
                <button className="cv-btn" type="button" onClick={() => setEditingServer(false)}>
                  Cancel
                </button>
              ) : null}
            </form>
          </div>
        </div>
      ) : detail && version !== null ? (
        <Workbench
          layout="column"
          detail={detail}
          version={version}
          frame={{ src: api.frameUrl(detail.meta.id, version) }}
          mutations={api.mutationsFor(detail.meta.id)}
          onDetail={setDetail}
          onVersion={setVersion}
          onSend={send}
          sendLabel={route ? "Send to chat" : "Copy feedback"}
          headerStart={picker}
          headerEnd={
            <>
              <button type="button" className="cv-icon" title="Server settings" onClick={() => setEditingServer(true)}>
                ⚙
              </button>
              {close}
            </>
          }
        />
      ) : (
        <div className="cv-workbench">
          <div className="cv-toolbar">
            {picker}
            <span className="cv-spacer" />
            {close}
          </div>
          <p className="cv-hint">
            {canvasId ? "Loading…" : "No canvases for this thread yet. Ask the agent to publish one with canvas_publish."}
          </p>
        </div>
      )}
      {notice ? (
        <div className="cv-notice" role="status" onClick={() => setNotice(null)}>
          {notice}
        </div>
      ) : null}
    </div>
  );
}
