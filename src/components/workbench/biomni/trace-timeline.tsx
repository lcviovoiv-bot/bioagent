"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import {
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Code2,
  Eye,
  Link2,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  normalizeSubagentTraceView,
  type SubagentTraceStepView,
  type SubagentTraceView,
} from "@/lib/agent/subagent";

/* ------------------------------------------------------------------ *
 * Biomni trace renderer
 *
 * The task page shows the A1 conversation as it was produced: one card per
 * step (thinking text, execute block, observation, tool call/result), the
 * upstream label, and a Round chip. Heavy payloads are folded by default and
 * only expand when the reader clicks the step header, matching the captured
 * Biomni sessions where PYTHON / Observation windows open on demand.
 *
 * Nothing here rewrites the model's own text: labels are the upstream ones
 * (Thinking / Observation / Answer, PYTHON / R / BASH for code) and payloads
 * are printed verbatim.
 * ------------------------------------------------------------------ */

export type TraceEvent =
  | { kind: "thinking"; round: number; text: string }
  | {
      kind: "tool";
      round: number;
      name: string;
      args?: string;
      status?: "running" | "done" | "error";
      text?: string;
    }
  | { kind: "tool_result"; round: number; name?: string; text: string; isError?: boolean }
  | { kind: "execute"; round: number; text: string }
  | { kind: "observation"; round: number; text: string }
  | { kind: "answer"; round: number; text: string }
  | {
      kind: "plan";
      round: number;
      title: string;
      status: "approved" | "pending" | "rejected" | "draft";
      statusLabel?: string;
      /** Real plan body when the backend persists it with the plan event. */
      bodyMarkdown?: string;
      steps?: { label: string; state?: string }[];
    }
  | { kind: "approved"; round: number; title?: string }
  | { kind: "sources"; round: number; count: number }
  | { kind: "error"; round: number; text: string }
  | { kind: "subagent"; round: number; subagent: SubagentTraceView }
  | { kind: "step"; round: number; label: string; text?: string };

export function traceRoundLabel(round: number, locale = "zh"): string {
  return locale === "en" ? "Round " + (round + 1) : "\u7b2c " + (round + 1) + " \u8f6e";
}

/**
 * WP7-d/B6-1 display switch. The page reads SHOW_SUBAGENT_TRACE into the
 * capability registry and wraps the task view once; every TraceTimeline below
 * (inline turn trace and the executor column) inherits it.
 */
const TraceDisplayContext = createContext<{ showSubagentTrace: boolean }>({ showSubagentTrace: false });

export function TraceDisplayProvider({
  showSubagentTrace = false,
  children,
}: {
  showSubagentTrace?: boolean;
  children: React.ReactNode;
}) {
  return (
    <TraceDisplayContext.Provider value={{ showSubagentTrace }}>
      {children}
    </TraceDisplayContext.Provider>
  );
}

/**
 * Upstream A1 marks the interpreter inside the execute block: `#!R` for R and
 * `#!BASH` for shell, everything else runs as Python (`a1.py` system prompt).
 * The card header shows that marker instead of assuming python for every block.
 */
export function traceCodeLanguage(code: string): "PYTHON" | "R" | "BASH" {
  const head = (code ?? "").trimStart();
  if (/^#!R\b/i.test(head)) return "R";
  if (/^#!BASH\b/i.test(head)) return "BASH";
  return "PYTHON";
}

function TraceRoundChip({ round }: { round: number }) {
  const { locale } = useI18n();
  return (
    <span className="rounded border border-border/70 bg-muted/50 px-1 py-0.5 text-[10px] tabular-nums text-muted-foreground">
      {traceRoundLabel(round, locale)}
    </span>
  );
}

/** Folded step body: header stays readable, payload opens on click. */
function TraceStep({
  round,
  icon,
  label,
  meta,
  preview,
  step,
  children,
  summaryExtra,
  onToggle,
}: {
  round: number;
  icon: React.ReactNode;
  label: string;
  meta?: React.ReactNode;
  preview?: string;
  step: string;
  children: React.ReactNode;
  summaryExtra?: React.ReactNode;
  onToggle?: React.ReactEventHandler<HTMLDetailsElement>;
}) {
  return (
    <details
      className="group rounded-md border border-border/70 bg-card"
      data-trace-step={step}
      data-collapsed="true"
      onToggle={onToggle}
    >
      <summary className="flex cursor-pointer select-none list-none items-center gap-1.5 px-2.5 py-1.5 [&::-webkit-details-marker]:hidden">
        <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground">
          {icon}
        </span>
        <span className="shrink-0 text-[11px] font-medium text-foreground/80">{label}</span>
        {meta}
        {preview ? (
          <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground">{preview}</span>
        ) : (
          <span className="min-w-0 flex-1" />
        )}
        {summaryExtra}
        <TraceRoundChip round={round} />
        <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}

function CopyCodeButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label="复制代码"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const write = navigator.clipboard?.writeText(code);
        if (!write) return;
        void write
          .then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          })
          .catch(() => undefined);
      }}
      className="rounded p-1 text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
    >
      {copied ? <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> : <Code2 className="h-3 w-3" aria-hidden="true" />}
    </button>
  );
}

const SUBAGENT_STEP_LABEL: Record<SubagentTraceStepView["kind"], string> = {
  status: "Status",
  thinking: "Thinking",
  tool: "Tool",
  result: "Result",
  error: "Error",
};

function SubagentStepIcon({ kind }: { kind: SubagentTraceStepView["kind"] }) {
  if (kind === "thinking") return <Brain className="h-2 w-2" aria-hidden="true" />;
  if (kind === "tool") return <Wrench className="h-2 w-2" aria-hidden="true" />;
  if (kind === "result") return <Eye className="h-2 w-2" aria-hidden="true" />;
  if (kind === "error") return <AlertTriangle className="h-2 w-2" aria-hidden="true" />;
  return <CircleDot className="h-2 w-2" aria-hidden="true" />;
}

function subagentStatusLabel(status: string): string {
  if (status === "queued" || status === "running" || status === "done" || status === "error" || status === "cancelled") {
    return status[0].toUpperCase() + status.slice(1);
  }
  return status;
}

function subagentStatusTone(status: string): string {
  if (status === "running") return "animate-pulse bg-primary";
  if (status === "error" || status === "cancelled") return "bg-destructive";
  if (status === "done") return "bg-primary/60";
  return "bg-muted-foreground/40";
}

/** ISO timestamps only: the label is deterministic in SSR and client output. */
function subagentTimeLabel(at: string): string {
  const match = /T(\d{2}:\d{2}:\d{2})/.exec(at);
  return match?.[1] ?? "";
}

/**
 * B6-1: one delegated child. With SHOW_SUBAGENT_TRACE off this stays the single
 * compact row; on, the same row folds open into the child's stored trace steps.
 * If the event only carries the task id, the detail body lazily reads
 * /api/subagents/[id] on first expand (the row itself is never rewritten).
 */
function SubagentTraceCard({
  round,
  subagent,
  showNested,
}: {
  round: number;
  subagent: SubagentTraceView;
  showNested: boolean;
}) {
  const { locale } = useI18n();
  const [fetched, setFetched] = useState<{ id: string; view: SubagentTraceView } | null>(null);
  const [load, setLoad] = useState<{ id: string; state: "loading" | "error" } | null>(null);

  // Scope fetched state to this child id: no effect is needed to reset it, and a
  // replayed/updated parent row can never show another child's trace.
  const fetchedView = fetched && fetched.id === subagent.id ? fetched.view : null;
  const current = fetchedView && fetchedView.steps.length ? fetchedView : subagent;
  const steps = current.steps;
  const loadState = load && load.id === subagent.id ? load.state : "idle";
  const status = subagentStatusLabel(current.status);
  const tone = subagentStatusTone(current.status);

  if (!showNested) {
    return (
      <div
        className="flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2.5 py-1.5"
        data-trace-step="subagent"
        data-subagent-id={current.id ?? ""}
        data-subagent-nested="false"
      >
        <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground">
          <Bot className="h-2.5 w-2.5" aria-hidden="true" />
        </span>
        <span className="shrink-0 text-[11px] font-medium text-foreground/80">{locale === "en" ? "Subagent" : "子智能体"}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-foreground">{current.name}</span>
        <span className="shrink-0 rounded border border-border/70 bg-muted/40 px-1 py-0.5 text-[10px] text-muted-foreground">
          {current.role}
        </span>
        <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", tone)} aria-hidden="true" />
        <span className="shrink-0 text-[10px] text-muted-foreground">{status}</span>
        <TraceRoundChip round={round} />
      </div>
    );
  }

  const loadNestedTrace: React.ReactEventHandler<HTMLDetailsElement> = (event) => {
    const id = current.id;
    if (!event.currentTarget.open || steps.length > 0 || !id || loadState === "loading") return;
    setLoad({ id, state: "loading" });
    void fetch(`/api/subagents/${encodeURIComponent(id)}`, {
      cache: "no-store",
      headers: { accept: "application/json" },
    })
      .then((response) => {
        if (!response.ok) throw new Error(`subagent_trace_${response.status}`);
        return response.json() as Promise<unknown>;
      })
      .then((body) => {
        const view = normalizeSubagentTraceView(body);
        if (!view) {
          setLoad({ id, state: "error" });
          return;
        }
        setFetched({ id, view });
        setLoad(null);
      })
      .catch(() => setLoad({ id, state: "error" }));
  };

  const previewSource = current.prompt || current.resultText;

  return (
    <TraceStep
      round={round}
      step="subagent"
      icon={<Bot className="h-2.5 w-2.5" aria-hidden="true" />}
      label="Subagent"
      meta={
        <>
          <span className="max-w-[14rem] shrink-0 truncate font-mono text-[10px] text-foreground" title={current.name}>
            {current.name}
          </span>
          <span className="shrink-0 rounded border border-border/70 bg-muted/40 px-1 py-0.5 text-[10px] text-muted-foreground">
            {current.role}
          </span>
        </>
      }
      preview={previewSource ? previewSource.replace(/\s+/g, " ").trim().slice(0, 120) : undefined}
      summaryExtra={
        <>
          <span className="flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground">
            <span className={cn("h-1.5 w-1.5 rounded-full", tone)} aria-hidden="true" />
            {status}
          </span>
          <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">{steps.length}</span>
        </>
      }
      onToggle={loadNestedTrace}
    >
      <div
        className="space-y-2 border-t border-border/60 bg-muted/20 p-2.5"
        data-subagent-nested="true"
        data-subagent-load={loadState}
      >
        {current.prompt ? (
          <div>
            <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{locale === "en" ? "Prompt" : "提示词"}</div>
            <p className="mt-0.5 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-foreground/90">
              {current.prompt}
            </p>
          </div>
        ) : null}

        {steps.length ? (
          <ol className="m-0 space-y-1 pl-0" data-subagent-steps={steps.length}>
            {steps.map((step, index) => {
              const time = step.at ? subagentTimeLabel(step.at) : "";
              return (
                <li
                  key={step.kind + "-" + index}
                  className="flex items-start gap-1.5"
                  data-subagent-step={step.kind}
                >
                  <span className="mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
                    <SubagentStepIcon kind={step.kind} />
                  </span>
                  <span className="w-12 shrink-0 text-[10px] font-medium text-muted-foreground">
                    {SUBAGENT_STEP_LABEL[step.kind]}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-foreground/90">
                    {step.text}
                  </span>
                  {time ? (
                    <time
                      className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground/70"
                      dateTime={step.at}
                    >
                      {time}
                    </time>
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : loadState === "loading" ? (
          <p className="text-[11px] text-muted-foreground">Loading nested trace…</p>
        ) : loadState === "error" ? (
          <p className="text-[11px] text-destructive">{locale === "en" ? "Nested trace unavailable." : "嵌套轨迹不可用。"}</p>
        ) : (
          <p className="text-[11px] text-muted-foreground/70">{locale === "en" ? "No nested trace steps." : "没有嵌套轨迹步骤。"}</p>
        )}

        {current.resultText ? (
          <div>
            <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{locale === "en" ? "Result" : "结果"}</div>
            <div className="mt-0.5 max-h-48 overflow-auto whitespace-pre-wrap break-words border border-border/60 bg-card p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
              {current.resultText}
            </div>
          </div>
        ) : null}

        {current.errorCode ? (
          <div className="rounded border border-destructive/40 bg-destructive/5 px-2 py-1 text-[11px] text-destructive">
            {current.errorCode}
          </div>
        ) : null}
      </div>
    </TraceStep>
  );
}

function ExecuteElapsed({ running }: { running: boolean }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  if (!running && seconds === 0) return null;
  return <span className="tabular-nums text-[10px] text-muted-foreground">{seconds}s</span>;
}

function TraceRow({ event, showSubagentTrace, executeRunning = false }: { event: TraceEvent; showSubagentTrace: boolean; executeRunning?: boolean }) {

  const { locale } = useI18n();
  if (event.kind === "subagent") {
    return <SubagentTraceCard round={event.round} subagent={event.subagent} showNested={showSubagentTrace} />;
  }
  if (event.kind === "thinking") {
    return (
      <TraceStep
        round={event.round}
        step="thinking"
        icon={<Brain className="h-2.5 w-2.5" aria-hidden="true" />}
        label={locale === "en" ? "Thinking" : "思考"}
        preview={event.text.replace(/\s+/g, " ").trim().slice(0, 120)}
      >
        <div className="whitespace-pre-wrap break-words border-t border-border/60 p-2.5 text-xs leading-relaxed text-foreground/90">
          {event.text}
        </div>
      </TraceStep>
    );
  }
  if (event.kind === "tool") {
    return (
      <TraceStep
        round={event.round}
        step="tool"
        icon={<Wrench className="h-2.5 w-2.5" aria-hidden="true" />}
        label={locale === "en" ? "Tool" : "\u5de5\u5177"}
        meta={
          <span className="shrink-0 rounded border border-border/70 bg-muted/50 px-1 py-0.5 font-mono text-[10px] text-foreground">
            {event.name}
          </span>
        }
        summaryExtra={
          event.status ? (
            <span
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                event.status === "running"
                  ? "animate-pulse bg-primary"
                  : event.status === "error"
                    ? "bg-destructive"
                    : "bg-muted-foreground/50",
              )}
              aria-label={event.status}
            />
          ) : null
        }
      >
        {event.args ? (
          <pre className="m-0 overflow-auto whitespace-pre-wrap break-words border-t border-border/60 p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
            {event.args}
          </pre>
        ) : null}
        {event.text ? (
          <pre className="m-0 overflow-auto whitespace-pre-wrap break-words border-t border-border/60 p-2 font-mono text-[11px] leading-relaxed text-foreground/80">
            {event.text}
          </pre>
        ) : null}
      </TraceStep>
    );
  }
  if (event.kind === "tool_result") {
    return (
      <TraceStep
        round={event.round}
        step="tool_result"
        icon={<Eye className="h-2.5 w-2.5" aria-hidden="true" />}
        label={locale === "en" ? "Result" : "\u7ed3\u679c"}
        meta={event.name ? <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{event.name}</span> : null}
        summaryExtra={event.isError ? <span className="shrink-0 text-destructive">{locale === "en" ? "error" : "出错"}</span> : null}
      >
        <pre className="m-0 overflow-auto whitespace-pre-wrap break-words border-t border-border/60 p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
          {event.text}
        </pre>
      </TraceStep>
    );
  }
  if (event.kind === "execute") {
    const language = traceCodeLanguage(event.text);
    return (
      <TraceStep
        round={event.round}
        step="execute"
        icon={<Code2 className="h-2.5 w-2.5" aria-hidden="true" />}
        label={language}
        summaryExtra={
          <>
            <ExecuteElapsed running={executeRunning} />
            <CopyCodeButton code={event.text} />
          </>
        }
      >
        <pre className="m-0 max-h-64 overflow-auto whitespace-pre border-t border-border/60 bg-muted/40 p-2 font-mono text-[11px] leading-relaxed text-foreground">
          {event.text}
        </pre>
      </TraceStep>
    );
  }
  if (event.kind === "observation") {
    return (
      <TraceStep
        round={event.round}
        step="observation"
        icon={<Eye className="h-2.5 w-2.5" aria-hidden="true" />}
        label={locale === "en" ? "Observation" : "\u89c2\u5bdf"}
        preview={event.text.replace(/\s+/g, " ").trim().slice(0, 120)}
      >
        <pre className="m-0 overflow-auto whitespace-pre-wrap break-words border-t border-border/60 bg-muted/40 p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
          {event.text}
        </pre>
      </TraceStep>
    );
  }
  if (event.kind === "answer") {
    return (
      <div className="rounded-md border border-primary/30 bg-primary/5 p-2 text-xs leading-relaxed text-foreground" data-trace-step="answer">
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-foreground/80">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          {locale === "en" ? "Answer" : "\u56de\u7b54"}
          <TraceRoundChip round={event.round} />
        </div>
        <div className="whitespace-pre-wrap break-words">{event.text}</div>
      </div>
    );
  }
  if (event.kind === "plan") {
    return (
      <div className="rounded-md border border-primary/40 bg-primary/10 px-2.5 py-2" data-trace-step="plan" data-plan-status={event.status}>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-foreground/80">{locale === "en" ? "Plan" : "计划"}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-foreground">{event.title}</span>
          <span className="rounded-full border border-primary/40 bg-primary/20 px-1.5 py-0.5 text-[10px] text-foreground">
            {event.statusLabel ?? event.status}
          </span>
        </div>
        {event.steps?.length ? (
          <ol className="mt-1 space-y-0.5 pl-4 text-[11px] text-muted-foreground">
            {event.steps.map((step, i) => (
              <li key={step.label + i} className="list-decimal">
                {step.label}
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    );
  }
  if (event.kind === "approved") {
    return (
      <div className="flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-[11px] text-foreground" data-trace-step="approved">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        <span className="font-medium">{locale === "en" ? "Approved" : "已批准"}</span>
        {event.title ? <span className="min-w-0 truncate text-muted-foreground">{event.title}</span> : null}
        <TraceRoundChip round={event.round} />
      </div>
    );
  }
  if (event.kind === "sources") {
    return (
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground" data-trace-step="sources">
        <Link2 className="h-3 w-3" aria-hidden="true" />
        {event.count + " sources"}
        <TraceRoundChip round={event.round} />
      </div>
    );
  }
  if (event.kind === "error") {
    return (
      <div className="rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-xs text-destructive" data-trace-step="error">
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          Error
          <TraceRoundChip round={event.round} />
        </div>
        <div className="whitespace-pre-wrap break-words">{event.text}</div>
      </div>
    );
  }
  return (
    <TraceStep
      round={event.round}
      step={event.kind}
      icon={<Code2 className="h-2.5 w-2.5" aria-hidden="true" />}
      label={event.label}
      preview={event.text ? event.text.replace(/\s+/g, " ").trim().slice(0, 120) : undefined}
    >
      {event.text ? (
        <pre className="m-0 overflow-auto whitespace-pre-wrap break-words border-t border-border/60 p-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
          {event.text}
        </pre>
      ) : null}
    </TraceStep>
  );
}

export function TraceTimeline({
  events,
  className,
  showSubagentTrace,
}: {
  events: TraceEvent[];
  className?: string;
  /** Overrides the inherited SHOW_SUBAGENT_TRACE display setting. */
  showSubagentTrace?: boolean;
}) {
  const inherited = useContext(TraceDisplayContext).showSubagentTrace;
  const nested = showSubagentTrace ?? inherited;
  if (!events.length) return null;
  return (
    <div className={cn("mt-2 space-y-2", className)} data-trace-timeline="true" data-trace-count={events.length}>
      {events.map((event, index) => (
        <TraceRow
          key={event.kind + "-" + event.round + "-" + index}
          event={event}
          showSubagentTrace={nested}
          executeRunning={event.kind === "execute" && index === events.length - 1}
        />
      ))}
    </div>
  );
}
