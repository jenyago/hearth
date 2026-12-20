/** Service worker registration, the update prompt, and online status. */
import { useSyncExternalStore } from "react";
import { create } from "zustand";

export const useUpdate = create<{ apply: (() => void) | null }>()(() => ({ apply: null }));

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  let accepted = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (accepted) window.location.reload();
  });

  const offer = (worker: ServiceWorker) => {
    useUpdate.setState({
      apply: () => {
        accepted = true;
        worker.postMessage({ type: "SKIP_WAITING" });
      },
    });
  };

  navigator.serviceWorker.register("/sw.js").then(
    (registration) => {
      if (registration.waiting && navigator.serviceWorker.controller) offer(registration.waiting);
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
          // With no controller this is the first install, not an update.
          if (worker.state === "installed" && navigator.serviceWorker.controller) offer(worker);
        });
      });
      window.setInterval(() => void registration.update().catch(() => undefined), 3_600_000);
    },
    (error: unknown) => console.warn("Offline mode is unavailable:", error),
  );
}

function subscribe(change: () => void): () => void {
  window.addEventListener("online", change);
  window.addEventListener("offline", change);
  return () => {
    window.removeEventListener("online", change);
    window.removeEventListener("offline", change);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine);
}
