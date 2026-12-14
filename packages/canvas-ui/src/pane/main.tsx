import { StrictMode, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";

import "../shared/styles.css";
import "./pane.css";
import { readThreadRoute, watchLocation } from "./location.ts";
import { Pane } from "./Pane.tsx";

const listeners = new Set<() => void>();
let route = readThreadRoute();
watchLocation(() => {
  const next = readThreadRoute();
  if (next?.environmentId === route?.environmentId && next?.threadId === route?.threadId) return;
  route = next;
  for (const listener of listeners) listener();
});

function Root() {
  const current = useSyncExternalStore(
    (onChange) => (listeners.add(onChange), () => listeners.delete(onChange)),
    () => route,
  );
  return <Pane route={current} />;
}

const host = document.createElement("aside");
host.id = "canvas-pane";
document.body.appendChild(host);
createRoot(host).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
