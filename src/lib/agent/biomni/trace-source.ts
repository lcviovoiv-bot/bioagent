/**
 * Which persisted event stream the task page should render.
 *
 * Historically the page preferred `traceEvents` whenever present and fell back
 * to the legacy `a1Events`. #496 WP7-k makes that choice a runtime switch
 * (`SESSION_DETAIL_SOURCE`): `trace` keeps the historical preference, `a1`
 * prefers the strict A1 stream when the row has it.
 *
 * Extracted as a pure function so both preferences are unit-tested without
 * mounting the workbench.
 */

export type SessionDetailSource = "a1" | "trace";

export type TraceSourceInput = {
  a1Events?: readonly unknown[];
  traceEvents?: readonly unknown[];
};

function hasRows(value: readonly unknown[] | undefined): value is readonly unknown[] {
  return Array.isArray(value) && value.length > 0;
}

export function pickTraceEvents(input: TraceSourceInput, source: SessionDetailSource = "a1"): readonly unknown[] {
  const { a1Events, traceEvents } = input;
  if (source === "a1") {
    if (hasRows(a1Events)) return a1Events;
    return hasRows(traceEvents) ? traceEvents : [];
  }
  if (hasRows(traceEvents)) return traceEvents;
  return hasRows(a1Events) ? a1Events : [];
}
