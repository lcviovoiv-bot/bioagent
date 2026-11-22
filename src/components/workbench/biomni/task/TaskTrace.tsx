"use client";

import { useState } from "react";
import { Download, Brain, ChevronRight, Code2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/client-auth";
import type { A1StreamEvent } from "@/lib/agent/stream-client";
import { planTraceSummary } from "@/lib/agent/biomni/a1-event-groups";
import { pickTraceEvents, type SessionDetailSource } from "@/lib/agent/biomni/trace-source";
import { normalizeSubagentTraceView } from "@/lib/agent/subagent";
import { TraceTimeline, type TraceEvent } from "@/components/workbench/biomni/overlays";
import { T, useI18n } from "@/lib/i18n";
import type { ChatMessage } from "./ChatColumn";

/* ------------------------------------------------------------------ *
 * task-8 trace normalizer
 *
 * Backend contract (api-contracts): message.traceEvents?: TraceEvent[] with
 * {type: tool_call|tool_result|plan|plan_approved|citation_sources|answer|
 * error|session_status_update} additive to the existing a1Event union. Old
 * rows have no traceEvents; fall back to a1Events + thinking so every
 * assistant turn can still expand its real trace. Unknown types render as a
 * neutral step — nothing is invented.
 * ------------------------------------------------------------------ */

type RawTrace = Record<string, unknown>;

function rawTrace(value: unknown): RawTrace | null {
  return value && typeof value === "object" ? (value as RawTrace) : null;
}
function traceText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}
function traceRound(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return Math.max(0, Math.floor(n));
}
function traceStringifyArgs(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === "string") return value;
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

export function normalizeTraceMessage(message: ChatMessage, source: SessionDetailSource = "trace"): TraceEvent[] {
  const out: TraceEvent[] = [];
  const push = (event: TraceEvent) => {
    const last = out.at(-1);
    if (event.kind === "thinking" && last?.kind === "thinking" && last.round === event.round) {
      last.text += event.text;
      return;
    }
    out.push(event);
  };
  // Backend returns traceEvents: [] for old rows; only prefer it when it has
  // rows, otherwise fall back to the legacy a1Events + thinking timeline.
  const sources = pickTraceEvents(
    { a1Events: message.a1Events, traceEvents: message.traceEvents },
    source,
  ) as unknown[];
  for (const value of sources) {
    const raw = rawTrace(value);
    if (!raw) continue;
    const type = String(raw.type ?? raw.kind ?? "");
    const round = traceRound(raw.round ?? raw.roundIndex);
    if (type === "thinking" || type === "thinking_delta") {
      push({ kind: "thinking", round, text: traceText(raw.text ?? raw.delta) });
    } else if (type === "execute") {
      push({ kind: "execute", round, text: traceText(raw.code ?? raw.text) });
    } else if (type === "observation") {
      push({ kind: "observation", round, text: traceText(raw.text) });
    } else if (type === "solution" || type === "answer") {
      push({ kind: "answer", round, text: traceText(raw.text) });
    } else if (type === "parse_error" || type === "error") {
      push({ kind: "error", round, text: traceText(raw.message ?? raw.text) });
    } else if (type === "tool_call" || type === "tool_use_start" || type === "tool_use") {
      const name = String(raw.name ?? raw.tool ?? raw.tool_name ?? "tool");
      const status = raw.status === "done" || raw.status === "error" ? raw.status : "running";
      const title = typeof raw.title === "string" ? raw.title : typeof raw.label === "string" ? raw.label : undefined;
      const durationMs = typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs) ? Math.max(0, Math.floor(raw.durationMs)) : undefined;
      push({
        kind: "tool",
        round,
        name,
        ...(title ? { title } : {}),
        args: traceStringifyArgs(raw.args ?? raw.arguments ?? raw.input),
        status,
        ...(durationMs !== undefined ? { durationMs } : {}),
      });
    } else if (type === "tool_result" || type === "tool_results" || type === "tool_output") {
      const durationMs = typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs) ? Math.max(0, Math.floor(raw.durationMs)) : undefined;
      push({
        kind: "tool_result",
        round,
        name: typeof raw.name === "string" ? raw.name : typeof raw.tool === "string" ? raw.tool : undefined,
        text: traceText(raw.text ?? raw.output ?? raw.result),
        isError: raw.isError === true || raw.error === true,
        ...(durationMs !== undefined ? { durationMs } : {}),
      });
    } else if (type === "subagent" || type === "subagent_trace" || type === "subagent_call") {
      // WP7-d/B6-1: the child row carries its own nested trace; the renderer
      // decides whether SHOW_SUBAGENT_TRACE expands it. A malformed row keeps
      // the old single "subagent" step instead of inventing children.
      const subagent = normalizeSubagentTraceView(raw);
      if (subagent) {
        push({ kind: "subagent", round, subagent });
      } else {
        push({ kind: "step", round, label: type, text: traceText(raw.text ?? raw.message) || undefined });
      }
    } else if (type === "plan") {
      const status = raw.status === "approved" || raw.status === "pending" || raw.status === "rejected" || raw.status === "draft" ? raw.status : "pending";
      const steps = Array.isArray(raw.steps)
        ? raw.steps.map((s) => { const step = rawTrace(s); return { label: String(step?.label ?? step?.title ?? ""), state: typeof step?.state === "string" ? step.state : undefined }; }).filter((s) => s.label)
        : undefined;
      push({
        kind: "plan",
        round,
        title: String(raw.title ?? "Plan"),
        status,
        statusLabel: typeof raw.statusLabel === "string" ? raw.statusLabel : undefined,
        bodyMarkdown: typeof raw.bodyMarkdown === "string" ? raw.bodyMarkdown : undefined,
        steps,
      });
    } else if (type === "plan_approved" || type === "approved") {
      push({ kind: "approved", round, title: typeof raw.title === "string" ? raw.title : undefined });
    } else if (type === "citation_sources" || type === "citations" || type === "sources") {
      const items = Array.isArray(raw.items) ? raw.items.length : 0;
      push({ kind: "sources", round, count: typeof raw.count === "number" ? raw.count : items });
    } else if (type === "session_status_update" || type === "status") {
      push({ kind: "step", round, label: String(raw.status ?? "status"), text: undefined });
    } else if (type) {
      push({ kind: "step", round, label: type, text: traceText(raw.text ?? raw.message) || undefined });
    }
  }
  const hasThinking = out.some((event) => event.kind === "thinking");
  if (!hasThinking && message.thinking?.length) {
    const fallback = message.thinking.map((step) => ({ kind: "thinking" as const, round: traceRound(step.round), text: String(step.text ?? "") }));
    out.unshift(...fallback);
  }
  out.sort((a, b) => a.round - b.round);
  return out;
}

/**
 * Plan/trace card for one assistant turn — the only way into the executor split.
 * The default layout is the single-column Biomni Lab view, so the card is a real
 * button (Enter/Space work) whose aria-expanded mirrors the split. It also acts
 * as the compact trace: the turn's first thinking step and its step labels stay
 * readable while the split is closed. Clicking again collapses back to one column.
 */
function PlanTraceCard({
  events,
  open,
  onToggle,
}: {
  events: A1StreamEvent[];
  open: boolean;
  onToggle: () => void;
}) {
  const { locale } = useI18n();
  const summary = planTraceSummary(events);
  if (!summary.steps) return null;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={open ? "bioagent-executor" : undefined}
      onClick={onToggle}
      className={cn(
        "mt-2 flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
        open ? "border-primary/40 bg-primary/5" : "border-border/70 bg-card hover:bg-muted/40",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border bg-card",
          open ? "border-primary/40 text-primary" : "border-border text-muted-foreground",
        )}
      >
        <Code2 className="h-2.5 w-2.5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-foreground/80">{locale === "en" ? "Planning" : "规划"}</span>
          <span className="rounded border border-border/70 bg-muted/50 px-1 py-0.5 text-[10px] tabular-nums text-muted-foreground">
            {summary.rounds} <T>{"轮 /"}</T>{summary.steps} <T>{"步"}</T></span>
        </span>
        {summary.thinking ? (
          <span className="mt-1 line-clamp-2 block whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
            {summary.thinking}
          </span>
        ) : null}
        {summary.labels.length ? (
          <span className="mt-1 flex flex-wrap gap-1">
            {summary.labels.map((label) => (
              <span
                key={label}
                className="rounded border border-border/70 bg-muted/40 px-1 py-0.5 text-[10px] text-muted-foreground"
              >
                {label}
              </span>
            ))}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 items-center gap-1 self-center text-[11px] text-muted-foreground">
        {open ? (locale === "en" ? "Hide traces" : "隐藏轨迹") : (locale === "en" ? "Show traces" : "显示轨迹")}
        <ChevronRight className={cn("h-3 w-3 transition-transform", open && "rotate-90")} aria-hidden="true" />
      </span>
    </button>
  );
}

/** Right-hand Biomni executor column: the full strict A1 trace for the turn the
 *  user opened from its plan/trace card (live events win while a turn runs). */
export function BiomniExecutorPanel({
  liveEvents,
  persisted,
  sending,
  onClose,
  sessionDetailSource = "trace",
  drawMolecule = false,
  autoModeAvailable = true,
}: {
  liveEvents: A1StreamEvent[];
  persisted?: ChatMessage;
  sending: boolean;
  onClose: () => void;
  sessionDetailSource?: SessionDetailSource;
  /** WP7-g: molecular drawing entry (from runtime capabilities). */
  drawMolecule?: boolean;
  /** WP7-e: whether the Auto Mode toggle is available at all. */
  autoModeAvailable?: boolean;
}) {
  const events = liveEvents.length ? liveEvents : persisted?.a1Events ?? [];
  const live = liveEvents.length > 0;
  const active = live || sending;
  return (
    <div id="bioagent-executor" className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-border bg-muted/50 text-muted-foreground">
            <Code2 className="h-3 w-3" aria-hidden="true" />
          </span>
          <span className="truncate text-sm font-medium text-foreground"><T>{"BioAgent 执行器"}</T></span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span
              aria-hidden="true"
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                active ? "animate-pulse bg-primary" : "bg-muted-foreground/40",
              )}
            />
            {active ? "执行器正在处理" : "最近一轮"}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭执行器"
            title="关闭执行器"
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {events.length || persisted?.thinking?.length ? (
          <TraceTimeline
            events={normalizeTraceMessage({
              id: "executor",
              role: "assistant",
              content: "",
              a1Events: events as unknown as A1StreamEvent[],
              thinking: persisted?.thinking,
            }, sessionDetailSource)}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center text-muted-foreground">
            <Brain className="h-6 w-6 opacity-60" aria-hidden="true" />
            <p className="text-sm"><T>{"暂无 A1 执行轨迹"}</T></p>
            <p className="text-xs"><T>{"开启 BioAgent A1 对话后，思考、代码与观测会显示在这里。"}</T></p>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * P1 — 「导出轨迹」: the run's durable event log as one JSON file.
 *
 * The export is a snapshot a user can attach to a bug report or re-read later:
 * `{ runId, engine, startedAt, events[] }`. Events come from the read-only
 * `/api/agent-runs/[id]/trace` route (the authoritative persisted log) and fall
 * back to the live subscription's events when that request fails — an export
 * from a stale-but-real timeline beats a "导出失败" toast.
 * ------------------------------------------------------------------ */

export type TraceExportEvent = {
  seq: number;
  type: string;
  payload?: unknown;
  createdAt?: string;
};

export type TraceExportPayload = {
  runId: string;
  engine: { name: string; version: string } | null;
  startedAt: string | null;
  events: TraceExportEvent[];
};

/** Shape returned by `GET /api/agent-runs/[id]/trace` (extra fields ignored). */
type TraceSnapshot = {
  engine?: unknown;
  startedAt?: unknown;
  events?: unknown;
};

function normalizeExportEvent(raw: unknown): TraceExportEvent | null {
  const row = rawTrace(raw);
  if (!row) return null;
  const seq = typeof row.seq === "number" && Number.isFinite(row.seq) ? row.seq : null;
  const type = typeof row.type === "string" ? row.type.trim() : "";
  if (seq === null || !type) return null;
  return {
    seq,
    type,
    ...(row.payload !== undefined ? { payload: row.payload } : {}),
    ...(typeof row.createdAt === "string" ? { createdAt: row.createdAt } : {}),
  };
}

/** Pure: normalizes + orders events, drops malformed rows, never throws. */
export function buildTraceExport(input: {
  runId: string;
  engine?: { name?: unknown; version?: unknown } | null;
  startedAt?: string | null;
  events?: unknown[] | null;
}): TraceExportPayload {
  const events = (input.events ?? [])
    .map(normalizeExportEvent)
    .filter((event): event is TraceExportEvent => event !== null)
    .sort((a, b) => a.seq - b.seq);
  const name = typeof input.engine?.name === "string" ? input.engine.name.trim() : "";
  const version = typeof input.engine?.version === "string" ? input.engine.version.trim() : "";
  return {
    runId: input.runId,
    engine: name && version ? { name, version } : null,
    startedAt: typeof input.startedAt === "string" && input.startedAt ? input.startedAt : null,
    events,
  };
}

export function traceExportJson(payload: TraceExportPayload): string {
  return JSON.stringify(payload, null, 2);
}

/** Browser-only: save the JSON through a blob URL. Returns false when it could not. */
export function saveTraceJson(filename: string, text: string): boolean {
  if (typeof document === "undefined" || typeof URL?.createObjectURL !== "function") return false;
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

export function TraceExportButton({
  runId,
  locale,
  engine = null,
  startedAt = null,
  events = [],
  disabled = false,
  className,
}: {
  runId: string;
  locale: "zh" | "en";
  engine?: { name: string; version: string } | null;
  startedAt?: string | null;
  events?: unknown[] | null;
  disabled?: boolean;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const en = locale === "en";

  async function onClick() {
    if (!runId || busy) return;
    setBusy(true);
    setError("");
    try {
      let snapshot: TraceSnapshot | null = null;
      try {
        const response = await fetch(`/api/agent-runs/${encodeURIComponent(runId)}/trace`, {
          credentials: "same-origin",
          headers: { ...authHeaders() },
        });
        if (response.ok) snapshot = (await response.json()) as TraceSnapshot;
      } catch {
        /* fall back to the in-memory timeline */
      }
      const payload = buildTraceExport({
        runId,
        engine: (snapshot?.engine as { name?: unknown; version?: unknown } | undefined) ?? engine,
        startedAt: (typeof snapshot?.startedAt === "string" ? snapshot.startedAt : startedAt) ?? null,
        events: Array.isArray(snapshot?.events) ? snapshot.events : events,
      });
      if (!saveTraceJson(`trace-${runId.slice(-8)}.json`, traceExportJson(payload))) {
        setError(en ? "Export failed" : "导出失败");
      }
    } catch {
      setError(en ? "Export failed" : "导出失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        data-trace-export="true"
        onClick={() => void onClick()}
        disabled={disabled || busy || !runId}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs transition-colors hover:bg-muted/50 disabled:opacity-50",
          className,
        )}
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        {busy ? (en ? "Exporting…" : "导出中…") : en ? "Export trace" : "导出轨迹"}
      </button>
      {error ? <span role="alert" className="text-[11px] text-destructive">{error}</span> : null}
    </span>
  );
}

