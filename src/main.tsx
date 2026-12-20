import "@fontsource-variable/fraunces";
import "@fontsource-variable/outfit";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "@/components/hearth/ErrorBoundary";
import { registerServiceWorker } from "@/lib/hearth/pwa";
import { Home } from "@/routes/Home";
import "@/styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root");

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <Home />
    </ErrorBoundary>
  </StrictMode>,
);

registerServiceWorker();
