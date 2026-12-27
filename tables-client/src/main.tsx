import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MaintenanceBoundary } from "@devils-toys/shared/maintenance";
import { App } from "./App";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/dm-mono/400.css";
import "@fontsource/dm-mono/500.css";
import "@fontsource/unbounded/600.css";
import "@devils-toys/shared/theme.css";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MaintenanceBoundary app="The Devil’s Tables">
      <App />
    </MaintenanceBoundary>
  </StrictMode>
);
