export interface ThreadRoute {
  readonly environmentId: string;
  readonly threadId: string;
}

const NOT_THREADS = new Set([
  "settings", "draft", "new", "linked", "issues", "pull-requests", "usage", "workflows", "pair",
]);

// The desktop app routes with the hash; a browser build routes with the path.
const usesHash = () => location.hash.startsWith("#/");

export function readThreadRoute(): ThreadRoute | null {
  const raw = usesHash() ? location.hash.slice(1) : location.pathname;
  const segments = raw.split("?")[0]!.split("/").filter(Boolean).map(decodeURIComponent);
  if (segments.length !== 2 || NOT_THREADS.has(segments[0]!)) return null;
  return { environmentId: segments[0]!, threadId: segments[1]! };
}

/** Calls back whenever the stock app navigates. */
export function watchLocation(onChange: () => void) {
  const fire = () => queueMicrotask(onChange);
  for (const name of ["pushState", "replaceState"] as const) {
    const original = history[name];
    history[name] = function (this: History, ...args: Parameters<History["pushState"]>) {
      const result = original.apply(this, args);
      fire();
      return result;
    };
  }
  addEventListener("popstate", fire);
  addEventListener("hashchange", fire);
}

/**
 * Opens T3 Code's own thread prompt link, which puts the text in that thread's composer as a
 * draft (asking first if one exists). See docs/user/prompt-links.md upstream.
 */
export function openPromptLink(route: ThreadRoute, prompt: string) {
  const path = `/${encodeURIComponent(route.environmentId)}/${encodeURIComponent(route.threadId)}?prompt=${encodeURIComponent(prompt)}`;
  if (usesHash()) {
    location.hash = path;
  } else {
    history.pushState(history.state, "", path);
    dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }
}
