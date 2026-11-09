"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronRight,
  Code2,
  Eye,
  Link2,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";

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
  | { kind: "step"; round: number; label: string; text?: string };

export function traceRoundLabel(round: number): string {
  return "Round " + (round + 1);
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
  return (
    <span className="rounded border border-border/70 bg-muted/50 px-1 py-0.5 text-[10px] tabular-nums text-muted-foreground">
      {traceRoundLabel(round)}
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
}: {
  round: number;
  icon: React.ReactNode;
  label: string;
  meta?: React.ReactNode;
  preview?: string;
  step: string;
  children: React.ReactNode;
  summaryExtra?: React.ReactNode;
}) {
  return (
    <details className="group rounded-md border border-border/70 bg-card" data-trace-step={step} data-collapsed="true">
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

function TraceRow({ event }: { event: TraceEvent }) {
  if (event.kind === "thinking") {
    return (
      <TraceStep
        round={event.round}
        step="thinking"
        icon={<Brain className="h-2.5 w-2.5" aria-hidden="true" />}
        label="Thinking"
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
        label="Tool"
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
        label="Result"
        meta={event.name ? <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{event.name}</span> : null}
        summaryExtra={event.isError ? <span className="shrink-0 text-destructive">error</span> : null}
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
        summaryExtra={<CopyCodeButton code={event.text} />}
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
        label="Observation"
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
          Answer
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
          <span className="text-[11px] font-medium text-foreground/80">Plan</span>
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
        <span className="font-medium">Approved</span>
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

export function TraceTimeline({ events, className }: { events: TraceEvent[]; className?: string }) {
  if (!events.length) return null;
  return (
    <div className={cn("mt-2 space-y-2", className)} data-trace-timeline="true" data-trace-count={events.length}>
      {events.map((event, index) => (
        <TraceRow key={event.kind + "-" + event.round + "-" + index} event={event} />
      ))}
    </div>
  );
}
