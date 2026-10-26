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

type RunEventsSnapshot = UseRunEventsResult & { runId: string | null };

function emptySnapshot(runId: string | null): RunEventsSnapshot {
  return { runId, events: [], state: runId ? "connecting" : "idle", error: null };
}

export function useRunEvents(runId: string | null): UseRunEventsResult {
  const [snapshot, setSnapshot] = useState<RunEventsSnapshot>(() => emptySnapshot(runId));

  useEffect(() => {
    if (!runId) {
      setSnapshot(emptySnapshot(null));
      return;
    }
    setSnapshot(emptySnapshot(runId));
    const client = new RunEventClient({
      runId,
      onEvents: (batch) => {
        setSnapshot((prev) => (prev.runId === runId ? { ...prev, events: prev.events.concat(batch) } : prev));
      },
      onReset: () => {
        setSnapshot((prev) => (prev.runId === runId ? { ...prev, events: [] } : prev));
      },
      onState: (next, err) => {
        setSnapshot((prev) => (prev.runId === runId ? { ...prev, state: next, error: err ?? null } : prev));
      },
    });
    void client.start();
    return () => {
      client.stop();
    };
  }, [runId]);

  // Effects run after commit. Project a fresh value for this run during render
  // so the first render after a runId change cannot expose the previous run.
  const current = snapshot.runId === runId ? snapshot : emptySnapshot(runId);
  return { events: current.events, state: current.state, error: current.error };
}
