import { useState } from "react";
import { z } from "zod";
import { eventSchema } from "@shared/schemas";
import { SECONDARY } from "@/components/hearth/classes";
import { request } from "@/lib/hearth/api";
import { describeEvent, formatClock } from "@/lib/hearth/geo";
import { useLive } from "@/lib/hearth/live";
import { ME, type CircleEvent } from "@/lib/hearth/types";
import { useUi } from "@/lib/hearth/ui";
import type { CircleView } from "@/lib/hearth/view";

const PAGE = 50;
const pageSchema = z.object({ events: z.array(eventSchema) });

function day(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function LogList({ view }: { view: CircleView }) {
  const session = useLive((s) => s.session);
  const selfId = session?.memberId;
  const [older, setOlder] = useState<CircleEvent[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const live = view.mode === "live";
  const [today] = useState(() => day(Date.now()));
  const items = live
    ? [...view.events, ...older.filter((o) => !view.events.some((e) => e.id === o.id))]
    : view.events;

  async function loadOlder() {
    const last = items.at(-1);
    if (!session || !last) return;
    setState("loading");
    try {
      const page = await request(
        {
          method: "GET",
          path: `/circles/${session.circleId}/events?before=${last.id}&limit=${PAGE}`,
          token: session.token,
        },
        pageSchema,
      );
      setOlder((held) => [
        ...held,
        ...page.events.map((e) => ({
          id: e.id,
          kind: e.kind,
          memberId: e.memberId === selfId ? ME : e.memberId,
          memberName: e.memberName,
          at: e.at,
          placeName: e.placeName ?? undefined,
          note: e.note ?? undefined,
        })),
      ]);
      setState(page.events.length < PAGE ? "done" : "idle");
    } catch (error) {
      setState("idle");
      useUi.getState().toast(error instanceof Error ? error.message : "Couldn’t load.", "error");
    }
  }

  if (items.length === 0) {
    return <p className="text-sm text-clay">Nothing yet. Movement will show up here.</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col">
        {items.map((item) => (
          <li key={item.id} className="flex gap-3 border-b border-line py-3">
            <time dateTime={new Date(item.at).toISOString()} className="w-16 shrink-0 text-sm text-clay tabular-nums">
              {formatClock(item.at)}
              {day(item.at) === today ? null : <span className="block text-xs">{day(item.at)}</span>}
            </time>
            <p className="min-w-0 text-sm wrap-break-word">{describeEvent(item, view.members, view.places)}</p>
          </li>
        ))}
      </ol>
      {live && state !== "done" && items.length >= PAGE ? (
        <button type="button" className={SECONDARY} disabled={state === "loading"} onClick={() => void loadOlder()}>
          {state === "loading" ? "Loading…" : "Load older"}
        </button>
      ) : null}
    </div>
  );
}
