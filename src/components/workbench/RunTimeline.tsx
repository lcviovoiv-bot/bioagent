"use client";

import { useRunEvents, type UseRunEventsResult } from "@/lib/agent/use-run-events";
import { RUN_EVENT_TERMINAL, type RunTimelineEvent } from "@/lib/agent/run-event-client";

/**
 * WB5A — the run event timeline (server-owned terminal semantics, bounded
 * client). ResearchRunPane (WB4) owns where this mounts; this component only
 * renders. Native elements + workbench token classes; SSR renders the empty
 * shell because the subscription is a client effect.
 *
 * Controlled mode (WB4A integration): when the host page already holds the
 * single `useRunEvents` subscription, it passes `source` and this component
 * renders that data WITHOUT opening a second connection (its own hook runs
 * with a null run id and stays idle) — one run, one subscription.
 */
const STATE_COPY: Record<string, string> = {
  idle: "未订阅",
  connecting: "连接中…",
  streaming: "接收事件中…",
  reconnecting: "连接中断，正在从断点续传…",
  closed: "已按终态结束",
  error: "已停止",
};

function timeLabel(event: RunTimelineEvent): string {
  const created = (event.payload as { at?: string; time?: string } | null)?.at
    ?? (event.payload as { at?: string; time?: string } | null)?.time;
  return typeof created === "string" ? created : `#${event.seq}`;
}

export function RunTimeline({ runId, source }: { runId: string; source?: UseRunEventsResult }) {
  const own = useRunEvents(source ? null : runId);
  const { events, state, error } = source ?? own;
  const terminalEvent = [...events].reverse().find((event) => RUN_EVENT_TERMINAL.has(event.type));

  return (
    <section aria-label="运行事件时间线" className="rounded-xl border border-border bg-card shadow-sm">
      <header className="flex items-center justify-between gap-2 px-4 py-3">
        <h3 className="text-sm font-medium text-foreground">事件时间线</h3>
        <p
          role="status"
          aria-live="polite"
          className={error ? "text-xs text-rose-600 dark:text-rose-400" : "text-xs text-muted-foreground"}
        >
          {error ? `${STATE_COPY[state] ?? state}：${error.message}` : STATE_COPY[state] ?? state}
        </p>
      </header>
      <ol className="max-h-96 space-y-1 overflow-y-auto px-4 pb-4">
        {events.length === 0 && !error && (
          <li className="text-xs text-muted-foreground">暂无事件</li>
        )}
        {events.map((event) => {
          const terminal = RUN_EVENT_TERMINAL.has(event.type);
          return (
            <li
              key={event.seq}
              data-seq={event.seq}
              className={
                terminal
                  ? "rounded-md bg-muted px-2 py-1 text-xs font-medium text-foreground"
                  : "rounded-md px-2 py-1 text-xs text-muted-foreground"
              }
            >
              <span className="mr-2 font-mono text-[11px] text-muted-foreground">{timeLabel(event)}</span>
              <span className="mr-2 rounded bg-background px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                {event.type}
              </span>
              <span>{summarizePayload(event)}</span>
            </li>
          );
        })}
      </ol>
      {terminalEvent && (
        <footer className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
          终态：{terminalEvent.type}（事件 #{terminalEvent.seq}，服务端判定）
        </footer>
      )}
    </section>
  );
}

function summarizePayload(event: RunTimelineEvent): string {
  const payload = event.payload as { step?: unknown; message?: unknown; detail?: unknown } | null;
  for (const key of ["message", "detail", "step"] as const) {
    const value = payload?.[key];
    if (typeof value === "string" && value.trim()) return value.slice(0, 120);
    if (typeof value === "number") return String(value);
  }
  return "";
}

export default RunTimeline;
