/**
 * Script injected into every canvas page. It turns clicks into anchors while commenting and
 * draws the pins inside the page so they scroll with it. Talks to the viewer with postMessage.
 */
const FRAME_SCRIPT = String.raw`(() => {
  if (window.__canvasPins) return;
  window.__canvasPins = true;
  const post = (msg) => parent.postMessage(msg, "*");
  let commenting = false;
  let pins = [];
  let selected = null;

  const style = document.createElement("style");
  style.textContent = [
    "#__cv-layer{position:absolute;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none}",
    "#__cv-layer button{all:unset;position:absolute;box-sizing:border-box;width:24px;height:24px;margin:-24px 0 0 0;border-radius:12px 12px 12px 2px;background:#f97316;color:#fff;font:600 12px/24px system-ui,sans-serif;text-align:center;cursor:pointer;pointer-events:auto;box-shadow:0 1px 4px rgba(0,0,0,.35)}",
    "#__cv-layer button[data-resolved]{background:#71717a;opacity:.7}",
    "#__cv-layer button[data-selected]{outline:2px solid #fff;box-shadow:0 0 0 4px #f97316}",
    "#__cv-hover{position:absolute;pointer-events:none;z-index:2147483645;border:2px dashed #f97316;border-radius:3px;display:none}",
    "html[data-cv-commenting],html[data-cv-commenting] *{cursor:crosshair!important}",
  ].join("\n");

  const layer = document.createElement("div");
  layer.id = "__cv-layer";
  const hover = document.createElement("div");
  hover.id = "__cv-hover";

  const mount = () => {
    document.head.appendChild(style);
    document.body.appendChild(layer);
    document.body.appendChild(hover);
  };

  const ours = (el) => el && (el.id === "__cv-layer" || el.id === "__cv-hover" || (el.closest && el.closest("#__cv-layer")));

  const selectorFor = (el) => {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.body && node !== document.documentElement) {
      if (node.id && document.querySelectorAll("#" + CSS.escape(node.id)).length === 1) {
        parts.unshift("#" + CSS.escape(node.id));
        break;
      }
      const tag = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (!parent) { parts.unshift(tag); break; }
      const same = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
      parts.unshift(same.length > 1 ? tag + ":nth-of-type(" + (same.indexOf(node) + 1) + ")" : tag);
      node = parent;
    }
    if (parts.length === 0 || (!parts[0].startsWith("#"))) parts.unshift("body");
    return parts.join(" > ");
  };

  const textOf = (el) => (el.innerText || el.getAttribute("aria-label") || el.getAttribute("alt") || el.tagName.toLowerCase()).replace(/\s+/g, " ").trim().slice(0, 80);

  const docRect = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left + scrollX, top: r.top + scrollY, width: r.width, height: r.height };
  };

  const render = () => {
    layer.textContent = "";
    const orphans = [];
    for (const pin of pins) {
      let el = null;
      try { el = document.querySelector(pin.anchor.selector); } catch {}
      if (!el) { orphans.push(pin.id); continue; }
      const r = docRect(el);
      const b = document.createElement("button");
      b.textContent = String(pin.n);
      b.title = pin.anchor.text;
      b.style.left = r.left + r.width * pin.anchor.x + "px";
      b.style.top = r.top + r.height * pin.anchor.y + "px";
      if (pin.resolved) b.dataset.resolved = "";
      if (pin.id === selected) b.dataset.selected = "";
      b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); post({ canvas: "select", id: pin.id }); });
      layer.appendChild(b);
    }
    post({ canvas: "orphans", ids: orphans });
  };

  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; render(); });
  };

  document.addEventListener("mousemove", (e) => {
    if (!commenting) return;
    const el = e.target;
    if (!el || ours(el) || el === document.documentElement || el === document.body) { hover.style.display = "none"; return; }
    const r = docRect(el);
    Object.assign(hover.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
  }, true);

  document.addEventListener("click", (e) => {
    if (!commenting || ours(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.target.nodeType === 1 ? e.target : e.target.parentElement;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const clamp = (v) => Math.min(1, Math.max(0, v));
    post({ canvas: "pick", anchor: {
      selector: selectorFor(el),
      text: textOf(el),
      x: r.width ? clamp((e.clientX - r.left) / r.width) : 0.5,
      y: r.height ? clamp((e.clientY - r.top) / r.height) : 0.5,
    } });
  }, true);

  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const msg = e.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.canvas === "mode") {
      commenting = !!msg.commenting;
      document.documentElement.toggleAttribute("data-cv-commenting", commenting);
      if (!commenting) hover.style.display = "none";
    } else if (msg.canvas === "pins") {
      pins = Array.isArray(msg.pins) ? msg.pins : [];
      selected = msg.selected ?? null;
      schedule();
    }
  });

  const start = () => {
    mount();
    new ResizeObserver(schedule).observe(document.documentElement);
    new MutationObserver((records) => {
      if (records.some((r) => !ours(r.target))) schedule();
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
    addEventListener("load", schedule);
    post({ canvas: "ready" });
  };
  if (document.body) start(); else addEventListener("DOMContentLoaded", start);
})();`;

/** Returns the canvas page with the pin script appended. */
export function withFrameScript(html: string): string {
  const tag = `<script>${FRAME_SCRIPT}</script>`;
  const at = html.search(/<\/body>/i);
  return at === -1 ? html + tag : html.slice(0, at) + tag + html.slice(at);
}
