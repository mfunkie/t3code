/** Where a comment is pinned: an element in the canvas plus a point inside it (0..1). */
export interface Anchor {
  readonly selector: string;
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

export type CommentStatus = "open" | "resolved";

export interface CanvasComment {
  readonly id: string;
  readonly canvasId: string;
  /** Version the comment was written on. Open comments follow later versions. */
  readonly version: number;
  readonly anchor: Anchor | null;
  readonly body: string;
  readonly status: CommentStatus;
  readonly createdAt: string;
  readonly sentAt?: string;
  readonly resolvedAt?: string;
  readonly resolution?: string;
}

export interface CanvasVersion {
  readonly n: number;
  readonly createdAt: string;
  readonly note?: string;
}

export interface CanvasMeta {
  readonly id: string;
  readonly title: string;
  /** T3 Code thread that published it, when the agent's environment exposes one. */
  readonly threadId: string | null;
  readonly versions: ReadonlyArray<CanvasVersion>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CanvasSummary extends CanvasMeta {
  readonly openComments: number;
}

export interface CanvasDetail {
  readonly meta: CanvasMeta;
  readonly comments: ReadonlyArray<CanvasComment>;
}

/** postMessage protocol between a viewer and the script injected into each canvas page. */
export interface PinView {
  readonly id: string;
  readonly n: number;
  readonly anchor: Anchor;
  readonly resolved: boolean;
}

export type ToFrame =
  | { readonly canvas: "mode"; readonly commenting: boolean }
  | { readonly canvas: "pins"; readonly pins: ReadonlyArray<PinView>; readonly selected: string | null };

export type FromFrame =
  | { readonly canvas: "ready" }
  | { readonly canvas: "pick"; readonly anchor: Anchor }
  | { readonly canvas: "select"; readonly id: string }
  | { readonly canvas: "orphans"; readonly ids: ReadonlyArray<string> };

export const DEFAULT_PORT = 4821;
