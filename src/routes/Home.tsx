import { useEffect } from "react";
import { AppShell } from "@/components/hearth/AppShell";
import { useUi } from "@/lib/hearth/ui";

/** The one screen. `/join/<code>` opens it with the join dialog filled in. */
export function Home() {
  useEffect(() => {
    const match = /^\/join\/([^/]+)\/?$/.exec(window.location.pathname);
    if (!match?.[1]) return;
    useUi.getState().openDialog({ kind: "circle", code: match[1] });
    // Keep the code out of history once it has been read.
    window.history.replaceState(null, "", "/");
  }, []);

  return <AppShell />;
}
