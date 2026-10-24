"use client";

import { useEffect, useState } from "react";
import {
  RunEventClient,
  type RunEventClientError,
  type RunEventClientState,
  type RunTimelineEvent,
} from "@/lib/agent/run-event-client";

/**
 * WB5A — subscribe a component to a run's durable SSE event stream.
 *
 * Lifecycle guarantees the tests pin down:
 * - mount starts exactly one subscription; unmount (or switching runId) aborts
 *   the in-flight fetch and clears every backoff timer — a late response for
 *   the previous run can never surface into state;
 * - a 401/403 resets the accumulated events (ownership lost mid-stream must
 *   not keep showing another run's data) and stops;
 * - the event array only ever grows by accepted batches, bounded client-side
 *   (maxEvents) so a long-running stream cannot grow the tab without limit;
 * - the server owns the terminal/unknown semantics: only a
 *   completed/failed/cancelled event closes the subscription as "closed"; a
 *   bare disconnect keeps reconnecting from the last acknowledged seq.
 */
export type UseRunEventsResult = {
  events: RunTimelineEvent[];
  state: RunEventClientState | "idle";
  error: RunEventClientError | null;
};

export function useRunEvents(runId: string | null): UseRunEventsResult {
  const [events, setEvents] = useState<RunTimelineEvent[]>([]);
  const [state, setState] = useState<RunEventClientState | "idle">("idle");
  const [error, setError] = useState<RunEventClientError | null>(null);

  useEffect(() => {
    if (!runId) {
      setState("idle");
      setEvents([]);
      setError(null);
      return;
    }
    setEvents([]);
    setError(null);
    setState("connecting");
    const client = new RunEventClient({
      runId,
      onEvents: (batch) => {
        setEvents((prev) => prev.concat(batch));
      },
      onReset: () => {
        setEvents([]);
      },
      onState: (next, err) => {
        setState(next);
        setError(err ?? null);
      },
    });
    void client.start();
    return () => {
      client.stop();
    };
  }, [runId]);

  return { events, state, error };
}
