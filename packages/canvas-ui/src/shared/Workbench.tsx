import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Anchor, CanvasComment, CanvasDetail, FromFrame, PinView, ToFrame } from "canvas-mcp/types";

import { openComments, pinNumbers, relativeTime, unsentComments } from "./format.ts";

export type Frame = { readonly src: string } | { readonly srcdoc: string };

export type CommentAction = "edit" | "resolve" | "reopen" | "delete";

export interface CanvasMutations {
  readonly add: (version: number, anchor: Anchor | null, body: string) => Promise<CanvasDetail>;
  readonly change: (action: CommentAction, ids: ReadonlyArray<string>, body?: string) => Promise<CanvasDetail>;
}

interface Props {
  readonly detail: CanvasDetail;
  readonly version: number;
  readonly frame: Frame | null;
  readonly mutations: CanvasMutations;
  readonly onDetail: (detail: CanvasDetail) => void;
  readonly onVersion: (version: number) => void;
  readonly onSend: (comments: ReadonlyArray<CanvasComment>) => Promise<void>;
  readonly sendLabel: string;
  readonly headerStart?: ReactNode;
  readonly headerEnd?: ReactNode;
  readonly layout: "column" | "split";
}

function CanvasFrame(props: {
  frame: Frame;
  commenting: boolean;
  pins: ReadonlyArray<PinView>;
  selected: string | null;
  onMessage: (msg: FromFrame) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(0);
  const onMessage = useRef(props.onMessage);
  onMessage.current = props.onMessage;

  // Syncs with the framed page, which only exists outside React.
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (event.source !== ref.current?.contentWindow) return;
      const msg = event.data as FromFrame | undefined;
      if (!msg || typeof msg !== "object" || !("canvas" in msg)) return;
      if (msg.canvas === "ready") setReady((n) => n + 1);
      else onMessage.current(msg);
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const post = (msg: ToFrame) => ref.current?.contentWindow?.postMessage(msg, "*");
    post({ canvas: "mode", commenting: props.commenting });
    post({ canvas: "pins", pins: props.pins, selected: props.selected });
  }, [ready, props.commenting, props.pins, props.selected]);

  return (
    <iframe
      ref={ref}
      className="cv-frame"
      title="Canvas"
      sandbox="allow-scripts allow-forms allow-popups"
      {...("src" in props.frame ? { src: props.frame.src } : { srcDoc: props.frame.srcdoc })}
    />
  );
}

export function Workbench(props: Props) {
  const { detail, version } = props;
  const [commenting, setCommenting] = useState(false);
  const [draft, setDraft] = useState<{ anchor: Anchor | null; body: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [orphans, setOrphans] = useState<ReadonlySet<string>>(new Set());
  const [showResolved, setShowResolved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const numbers = useMemo(() => pinNumbers(detail.comments), [detail.comments]);
  const latest = detail.meta.versions.at(-1)!.n;
  // Open comments follow the design forward; resolved ones stay on the version they were left on.
  const visible = detail.comments.filter((c) =>
    c.status === "open" ? c.version <= version : showResolved && c.version === version,
  );
  const pinList: ReadonlyArray<PinView> = visible.flatMap((c) =>
    c.anchor ? [{ id: c.id, n: numbers.get(c.id)!, anchor: c.anchor, resolved: c.status === "resolved" }] : [],
  );
  const pinsKey = JSON.stringify(pinList);
  // Keeps the array identity stable so the frame is only re-posted when pins really change.
  const pins = useMemo(() => pinList, [pinsKey]);
  const unsent = unsentComments(detail.comments);
  const resolvedCount = detail.comments.length - openComments(detail.comments).length;

  const run = async (work: () => Promise<CanvasDetail | void>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await work();
      if (next) props.onDetail(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onFrameMessage = (msg: FromFrame) => {
    if (msg.canvas === "pick") {
      setDraft({ anchor: msg.anchor, body: "" });
      setSelected(null);
    } else if (msg.canvas === "select") {
      setSelected(msg.id);
      document.getElementById(`cv-comment-${msg.id}`)?.scrollIntoView({ block: "nearest" });
    } else if (msg.canvas === "orphans") {
      setOrphans(new Set(msg.ids));
    }
  };

  const saveDraft = () =>
    draft &&
    draft.body.trim() &&
    run(async () => {
      const next = await props.mutations.add(version, draft.anchor, draft.body);
      setDraft(null);
      return next;
    });

  return (
    <div className={`cv-workbench cv-${props.layout}`}>
      <header className="cv-toolbar">
        {props.headerStart}
        <select
          className="cv-select"
          aria-label="Version"
          value={version}
          onChange={(e) => props.onVersion(Number(e.target.value))}
        >
          {detail.meta.versions.toReversed().map((v) => (
            <option key={v.n} value={v.n}>
              v{v.n}
              {v.n === latest ? " (latest)" : ""}
              {v.note ? ` · ${v.note.slice(0, 40)}` : ""}
            </option>
          ))}
        </select>
        <span className="cv-spacer" />
        <button
          type="button"
          className={`cv-btn ${commenting ? "cv-btn-on" : ""}`}
          aria-pressed={commenting}
          title="Click anywhere on the canvas to pin a comment"
          onClick={() => setCommenting((v) => !v)}
        >
          {commenting ? "Commenting" : "Comment"}
        </button>
        {props.headerEnd}
      </header>

      <div className="cv-body">
        <div className="cv-stage">
          {props.frame ? (
            <CanvasFrame
              frame={props.frame}
              commenting={commenting}
              pins={pins}
              selected={selected}
              onMessage={onFrameMessage}
            />
          ) : (
            <div className="cv-empty">Loading…</div>
          )}
        </div>

        <section className="cv-comments" aria-label="Comments">
          {draft ? (
            <form
              className="cv-draft"
              onSubmit={(e) => {
                e.preventDefault();
                void saveDraft();
              }}
            >
              <div className="cv-draft-where">{draft.anchor ? draft.anchor.text || draft.anchor.selector : "Whole canvas"}</div>
              <textarea
                autoFocus
                className="cv-textarea"
                placeholder="What should change?"
                value={draft.body}
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void saveDraft();
                  if (e.key === "Escape") setDraft(null);
                }}
              />
              <div className="cv-row">
                <button type="button" className="cv-btn" onClick={() => setDraft(null)}>
                  Cancel
                </button>
                <button type="submit" className="cv-btn cv-btn-primary" disabled={busy || !draft.body.trim()}>
                  Add comment
                </button>
              </div>
            </form>
          ) : null}

          {visible.length === 0 && !draft ? (
            <p className="cv-hint">
              {commenting ? "Click the canvas to pin a comment." : "No comments yet. Turn on Comment, then click the canvas."}
            </p>
          ) : null}

          <ol className="cv-list">
            {visible.map((c) => (
              <li
                key={c.id}
                id={`cv-comment-${c.id}`}
                className={`cv-comment ${c.id === selected ? "cv-selected" : ""} ${c.status === "resolved" ? "cv-resolved" : ""}`}
                onClick={() => setSelected(c.id === selected ? null : c.id)}
              >
                <span className="cv-num">{numbers.get(c.id)}</span>
                <div className="cv-comment-main">
                  <div className="cv-comment-where">
                    {c.anchor ? c.anchor.text || c.anchor.selector : "Whole canvas"}
                    {c.anchor && orphans.has(c.id) ? <em> · not found on v{version}</em> : null}
                    {c.version !== version ? <em> · from v{c.version}</em> : null}
                  </div>
                  <div className="cv-comment-body">{c.body}</div>
                  <div className="cv-comment-meta">
                    {relativeTime(c.createdAt)}
                    {c.sentAt ? " · sent" : ""}
                    {c.resolution ? ` · ${c.resolution}` : ""}
                  </div>
                </div>
                <div className="cv-comment-actions" onClick={(e) => e.stopPropagation()}>
                  {c.status === "open" ? (
                    <button type="button" className="cv-icon" title="Resolve" onClick={() => run(() => props.mutations.change("resolve", [c.id]))}>
                      ✓
                    </button>
                  ) : (
                    <button type="button" className="cv-icon" title="Reopen" onClick={() => run(() => props.mutations.change("reopen", [c.id]))}>
                      ↺
                    </button>
                  )}
                  <button type="button" className="cv-icon" title="Delete" onClick={() => run(() => props.mutations.change("delete", [c.id]))}>
                    ✕
                  </button>
                </div>
              </li>
            ))}
          </ol>

          {error ? <p className="cv-error">{error}</p> : null}

          <footer className="cv-footer">
            {resolvedCount > 0 ? (
              <button type="button" className="cv-link" onClick={() => setShowResolved((v) => !v)}>
                {showResolved ? "Hide resolved" : `Show resolved (${resolvedCount})`}
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              className="cv-btn cv-btn-primary"
              disabled={busy || unsent.length === 0}
              onClick={() => run(() => props.onSend(unsent))}
            >
              {props.sendLabel}
              {unsent.length > 0 ? ` (${unsent.length})` : ""}
            </button>
          </footer>
        </section>
      </div>
    </div>
  );
}
