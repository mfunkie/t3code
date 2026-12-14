import { App } from "@modelcontextprotocol/ext-apps";
import { useEffect, useState } from "react";
import type { Anchor, CanvasComment, CanvasDetail } from "canvas-mcp/types";

import { feedbackMessage, openComments } from "../shared/format.ts";
import { Workbench, type CanvasMutations, type CommentAction } from "../shared/Workbench.tsx";

type Mode = "card" | "expanded" | "fullscreen";

interface Loaded extends CanvasDetail {
  readonly version: number;
  readonly html: string;
}

const app = new App({ name: "canvas-viewer", version: "0.1.0" }, { availableDisplayModes: ["inline", "fullscreen"] });

async function tool<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const result = await app.callServerTool({ name, arguments: args });
  if (result.isError) {
    const message = result.content?.find((c) => c.type === "text");
    throw new Error(message && "text" in message ? message.text : `${name} failed.`);
  }
  return result.structuredContent as T;
}

export function InlineApp() {
  const [target, setTarget] = useState<{ canvasId: string; version: number; title: string } | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [mode, setMode] = useState<Mode>("card");
  const [dark, setDark] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Connects to the T3 Code host, which hands over this tool call's result.
  useEffect(() => {
    app.ontoolresult = ({ structuredContent }) => {
      const sc = structuredContent as { canvasId?: string; version?: number; title?: string } | undefined;
      if (sc?.canvasId && sc.version) setTarget({ canvasId: sc.canvasId, version: sc.version, title: sc.title ?? "Canvas" });
    };
    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) setDark(ctx.theme === "dark");
      if (ctx.displayMode) setMode((m) => (ctx.displayMode === "fullscreen" ? "fullscreen" : m === "fullscreen" ? "expanded" : m));
    };
    void app.connect().then(() => setDark(app.getHostContext()?.theme === "dark"));
  }, []);

  const load = async (version: number) => {
    if (!target) return;
    try {
      setLoaded(await tool<Loaded>("canvas_get", { canvasId: target.canvasId, version }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    if (target) void load(target.version);
  }, [target]);

  const rootClass = `cv-root cv-app ${dark ? "cv-dark" : ""}`;
  if (!target) return <div className={rootClass} />;

  const latest = loaded?.meta.versions.at(-1)?.n ?? target.version;
  const open = loaded ? openComments(loaded.comments).length : 0;

  const edit = async (action: CommentAction | "add" | "sent", extra: Record<string, unknown>) => {
    const detail = await tool<CanvasDetail>("canvas_comment", { canvasId: target.canvasId, action, ...extra });
    return detail;
  };
  const mutations: CanvasMutations = {
    add: (version: number, anchor: Anchor | null, body: string) => edit("add", { version, anchor, body }),
    change: (action, commentIds, body) => edit(action, { commentIds, ...(body === undefined ? {} : { body }) }),
  };

  const send = async (comments: ReadonlyArray<CanvasComment>) => {
    if (!loaded) return;
    await app.sendMessage({
      role: "user",
      content: [{ type: "text", text: feedbackMessage(loaded.meta, loaded.version, comments, loaded.comments) }],
    });
    const detail = await edit("sent", { commentIds: comments.map((c) => c.id) });
    setLoaded({ ...loaded, ...detail });
  };

  const fullscreen = async () => {
    const result = await app.requestDisplayMode({ mode: mode === "fullscreen" ? "inline" : "fullscreen" });
    setMode(result.mode === "fullscreen" ? "fullscreen" : "expanded");
  };

  if (mode === "card") {
    return (
      <div className={`${rootClass} cv-card`}>
        <div className="cv-card-main">
          <div className="cv-title">{loaded?.meta.title ?? target.title}</div>
          <div className="cv-card-meta">
            v{target.version}
            {latest > target.version ? ` · v${latest} is newer` : ""}
            {open > 0 ? ` · ${open} open comment${open === 1 ? "" : "s"}` : ""}
            {error ? ` · ${error}` : ""}
          </div>
        </div>
        <button type="button" className="cv-btn" onClick={() => setMode("expanded")}>
          Review here
        </button>
        <button type="button" className="cv-btn cv-btn-primary" onClick={() => void fullscreen()}>
          Full screen
        </button>
      </div>
    );
  }

  return (
    <div className={`${rootClass} ${mode === "fullscreen" ? "cv-fullscreen" : "cv-expanded"}`}>
      {loaded ? (
        <Workbench
          layout={mode === "fullscreen" ? "split" : "column"}
          detail={loaded}
          version={loaded.version}
          frame={{ srcdoc: loaded.html }}
          mutations={mutations}
          onDetail={(detail) => setLoaded({ ...loaded, ...detail })}
          onVersion={(v) => void load(v)}
          onSend={send}
          sendLabel="Send to chat"
          headerStart={<span className="cv-title">{loaded.meta.title}</span>}
          headerEnd={
            <>
              <button type="button" className="cv-btn" onClick={() => void fullscreen()}>
                {mode === "fullscreen" ? "Exit full screen" : "Full screen"}
              </button>
              {mode === "expanded" ? (
                <button type="button" className="cv-icon" title="Collapse" onClick={() => setMode("card")}>
                  ▴
                </button>
              ) : null}
            </>
          }
        />
      ) : (
        <div className="cv-empty">{error ?? "Loading…"}</div>
      )}
    </div>
  );
}
