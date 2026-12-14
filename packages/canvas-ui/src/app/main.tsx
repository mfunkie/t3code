import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "../shared/styles.css";
import "./app.css";
import { InlineApp } from "./InlineApp.tsx";

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <InlineApp />
  </StrictMode>,
);
