"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { apiFilesHref, runArtifactsToResultFiles } from "@/lib/workbench/run-results";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpDown,
  Bell,
  BellOff,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  CornerDownLeft,
  Columns2,
  Copy,
  Download,
  Eye,
  FileText,
  Folder,
  GitFork,
  House,
  Info,
  LayoutGrid,
  Lightbulb,
  List,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";
import { streamZhisheng, type A1StreamEvent, type ThinkingStep } from "@/lib/agent/stream-client";
import {
  a1EventLabel,
  groupA1Events,
  normalizeA1Events,
  planTraceSummary,
} from "@/lib/agent/biomni/a1-event-groups";
import { redactKernelPaths } from "@/lib/agent/biomni/kernel-paths";
import {
  parseClarificationCard,
  validateClarificationSubmission,
  type ClarificationAnswer,
  type ClarificationCard,
  type ClarificationQuestion,
  type ClarificationState,
  type ClarificationSubmission,
} from "@/lib/agent/clarification-contract";
import {
  ChatTopbar,
  Composer,
  HResizer,
  SectionBar,
  useDragHeight,
  useDragWidth,
} from "@/components/workbench/biomni/shell";
import { relativeTime } from "@/components/workbench/biomni/BiomniShell";
import {
  CapabilityNote,
  LAYOUT_PANELS,
  LayoutMenu,
  ModelPicker,
  PlanApprovalCard,
  ShareDialog,
  SourceBadge,
  TraceTimeline,
  type LayoutPanelKey,
  type ModelTier,
  type TraceEvent,
} from "@/components/workbench/biomni/overlays";
import type { AnchorBox } from "@/components/workbench/biomni/shell";
import { FilePreview } from "@/components/workbench/biomni/FilePreview";
import { ScienceReviewDialog } from "@/components/workbench/biomni/ScienceReviewDialog";
import { PanelStateView, panelViewState } from "@/components/workbench/biomni/PanelState";
import { useI18n, T } from "@/lib/i18n";
import { AppFrame } from "@/components/workbench/biomni/atlas/AppFrame";
import { APP_META, detectAppId } from "@/components/workbench/biomni/atlas/app-meta";
import type { MessageKey } from "@/lib/i18n/messages";
import { CLARIFICATION_DISABLED_CODE, CLARIFICATION_DISABLED_MESSAGE } from "@/lib/agent/a1/clarification-mode";

/* ---------------------------------------------------------------- *
 * Markdown 映射 —— 逐个元素对齐存档里的 class
 * （存档用 tailwind typography 的 prose，本工程未装该插件，
 *   所以按同名字号/间距显式还原）
 * ---------------------------------------------------------------- */

export const mdComponents: Components = {
  h1: ({ children }) => (
    <h1 className="mb-4 mt-6 break-words text-2xl font-bold first:mt-0">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-3 mt-5 break-words text-xl font-normal [&_strong]:font-normal">{children}</h2>
  ),
  h3: ({ children }) => <h3 className="mb-2 mt-4 break-words text-base font-semibold">{children}</h3>,
  p: ({ children }) => (
    <p className="mb-3 break-words leading-relaxed last:mb-0 [overflow-wrap:anywhere]">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="mb-3 ml-5 list-outside list-disc space-y-1 last:mb-0">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-3 ml-5 list-outside list-decimal space-y-1 last:mb-0">{children}</ol>
  ),
  li: ({ children }) => (
    <li className="break-words leading-normal [overflow-wrap:anywhere]">{children}</li>
  ),
  strong: ({ children }) => <strong className="break-words font-semibold">{children}</strong>,
  code: ({ className, children }) => {
    const isBlock = typeof className === "string" && className.includes("language-");
    if (isBlock) {
      return (
        <code className="block whitespace-pre px-4 py-3 pr-10 font-mono text-xs text-foreground">
          {children}
        </code>
      );
    }
    return (
      <code className="break-words rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <div className="my-4 w-full">
      <div className="relative overflow-hidden rounded-md bg-muted">
        <div className="absolute right-2 top-2 z-10">
          <button
            type="button"
            aria-label="复制"
            className="rounded p-1 transition-colors hover:bg-muted/50"
          >
            <Copy className="h-4 w-4 text-muted-foreground" />
          </button>
        </div>
        {/* 代码块横向滚动：窄屏上长路径/长参数不能撑破气泡，也不能被折断成多行。 */}
        <pre className="m-0 overflow-x-auto whitespace-pre bg-transparent p-0 font-mono text-xs text-foreground">
          {children}
        </pre>
      </div>
    </div>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-[var(--link)] underline underline-offset-2 hover:text-[var(--link-hover)]"
    >
      {children}
    </a>
  ),
  hr: () => <hr className="my-4 border-border" />,
  table: ({ children }) => (
    <div className="my-4 w-full overflow-x-auto">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-border px-2 py-1 text-left font-medium">{children}</th>
  ),
  td: ({ children }) => <td className="border border-border px-2 py-1">{children}</td>,
};

/** One result file the kernel produced for this turn, served by /api/files. */
export type MessageArtifact = {
  fileId?: string;
  name: string;
  href: string;
  mime?: string;
  size?: number;
  kind?: string;
};

const IMAGE_ARTIFACT_RE = /\.(png|jpe?g|svg|webp|gif)$/i;

function isImageArtifact(artifact: MessageArtifact): boolean {
  return (artifact.mime || "").startsWith("image/") || IMAGE_ARTIFACT_RE.test(artifact.name);
}

function artifactSizeLabel(size?: number): string {
  if (!size || size <= 0) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 本轮结果文件：图直接内联预览（结果栏之外的第二处可见性），其他文件给出可点击
 * 的 /api/files 链接。服务端只写相对 relPath，绝不把内核绝对路径带到这里。
 */
function MessageArtifacts({ artifacts }: { artifacts: MessageArtifact[] }) {
  if (!artifacts.length) return null;
  const images = artifacts.filter(isImageArtifact);
  const others = artifacts.filter((artifact) => !isImageArtifact(artifact));
  return (
    <div className="mt-3 space-y-2" data-testid="message-artifacts">
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground"><T>{"结果文件"}</T></div>
      {images.length ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {images.map((artifact) => (
            <a
              key={artifact.href}
              href={artifact.href}
              target="_blank"
              rel="noreferrer"
              className="group overflow-hidden rounded-lg border border-border bg-card transition-colors hover:border-primary/50"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`${artifact.href}?inline=1`}
                alt={artifact.name}
                className="max-h-80 w-full object-contain bg-white"
                loading="lazy"
              />
              <div className="flex items-center justify-between gap-2 border-t border-border/60 px-2 py-1.5 text-[11px]">
                <span className="min-w-0 flex-1 truncate text-foreground/80" title={artifact.name}>
                  {artifact.name}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {artifactSizeLabel(artifact.size)}
                </span>
              </div>
            </a>
          ))}
        </div>
      ) : null}
      {others.length ? (
        <ul className="space-y-1">
          {others.map((artifact) => (
            <li key={artifact.href}>
              <a
                href={artifact.href}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 rounded-md border border-border/70 px-2 py-1.5 text-xs transition-colors hover:bg-accent"
              >
                <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-foreground" title={artifact.name}>
                  {artifact.name}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {artifactSizeLabel(artifact.size)}
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

type ChatMessage = {
  id: string;
  role: string;
  content: string;
  cards?: unknown[];
  clarificationState?: ClarificationState;
  /** Visible reasoning steps persisted with the assistant turn. */
  thinking?: ThinkingStep[];
  /** Strict A1 protocol events persisted with the assistant turn. */
  a1Events?: A1StreamEvent[];
  /** Result files this turn produced (already copied into the workspace). */
  artifacts?: MessageArtifact[];
  /** Uploaded inputs the user attached to this turn (captured sessions). */
  attachments?: CapturedSessionAttachment[];
  /** task-8 unified trace events (tool/plan/answer/...); [] for old rows. */
  traceEvents?: unknown[];
};

/* ------------------------------------------------------------------ *
 * Captured Biomni session contract (data-driven, no synthetic bytes).
 *
 * A replay route (owns src/lib/biomni/captured-sessions/**) mounts
 * <ChatView capturedSession={fixture} />. Everything the task page shows —
 * skill chip, plan-approval card, attachments, trace toggles, sources,
 * follow-ups, capability footer, right-dock TODO steps and result groups —
 * comes from this fixture, so the exact captured session renders 1:1 while
 * the live backend keeps using /api/chat + /api/projects unchanged.
 * ------------------------------------------------------------------ */

export type CapturedSessionAttachment = { name: string; sizeBytes?: number };

export type CapturedPlanStepState = "done" | "running" | "pending";

export type CapturedPlanStep = { label: string; state?: CapturedPlanStepState };

export type CapturedSessionCard =
  | {
      kind: "plan-approval";
      title: string;
      status: "approved" | "pending" | "rejected";
      statusLabel?: string;
      bodyMarkdown: string;
      approvedReply?: string;
      steps?: CapturedPlanStep[];
    }
  | { kind: "traces"; seconds?: number }
  | { kind: "sources"; count: number; label?: string }
  | { kind: "followups"; questions: string[] }
  | { kind: "capability-footer"; text: string }
  | { kind: string; [key: string]: unknown };

export type CapturedSessionMessage = {
  id: string;
  role: "user" | "assistant" | "run_event" | string;
  content: string;
  attachments?: CapturedSessionAttachment[];
  cards?: CapturedSessionCard[];
  thinking?: { round: number; text: string }[];
  a1Events?: unknown[];
  traceEvents?: unknown[];
  createdAt?: string;
};

export type CapturedSessionTodo = {
  id?: string;
  label: string;
  state: CapturedPlanStepState;
};

export type CapturedSessionResultFile = {
  name: string;
  relPath: string;
  sizeBytes?: number;
  group?: string;
  mime?: string;
  kind?: string;
  createdAt?: string;
  /** false/omitted = captured metadata only; never render a fake download. */
  available?: boolean;
};

export type CapturedBiomniSession = {
  conversationId: string;
  title: string;
  skill?: string;
  runtimeLabel?: string;
  messages: CapturedSessionMessage[];
  todo?: CapturedSessionTodo[];
  /** Dock panels that start collapsed (capture: 计算/笔记 are 40px headers). */
  collapsed?: LayoutPanelKey[];
  results?: {
    groups?: { label: string; count: number }[];
    files: CapturedSessionResultFile[];
  };
};

/** A captured result row is metadata-only until a real byte source exists. */
export const CAPTURED_FILE_PREFIX = "captured:";

export function isCapturedResultFile(file: ResultFile): boolean {
  return String(file.id || "").startsWith(CAPTURED_FILE_PREFIX) || String(file.relPath || "").startsWith(CAPTURED_FILE_PREFIX);
}

function capturedCardsOf(message: ChatMessage): CapturedSessionCard[] {
  return Array.isArray(message.cards) ? (message.cards as CapturedSessionCard[]).filter(
    (card): card is CapturedSessionCard => Boolean(card) && typeof card === "object" && typeof (card as { kind?: unknown }).kind === "string",
  ) : [];
}

function capturedCardOf<K extends CapturedSessionCard["kind"]>(
  message: ChatMessage,
  kind: K,
): Extract<CapturedSessionCard, { kind: K }> | null {
  const hit = capturedCardsOf(message).find((card) => card.kind === kind);
  return (hit as Extract<CapturedSessionCard, { kind: K }> | undefined) ?? null;
}

function capturedMessagesToChat(messages: CapturedSessionMessage[]): ChatMessage[] {
  return messages.map((message) => ({
    id: message.id,
    role: message.role,
    content: message.content,
    cards: message.cards,
    thinking: Array.isArray(message.thinking) ? (message.thinking as ThinkingStep[]) : undefined,
    a1Events: normalizeA1Events(message.a1Events),
    traceEvents: Array.isArray(message.traceEvents) ? message.traceEvents : undefined,
    attachments: message.attachments,
  }));
}

function capturedResultsToResultFiles(files: CapturedSessionResultFile[]): ResultFile[] {
  return files.map((file) => ({
    // Metadata-only rows keep a marker id so every action surface can refuse
    // to fake a download/delete while still showing the captured name.
    id: file.available ? file.relPath : CAPTURED_FILE_PREFIX + file.relPath,
    name: file.name,
    // Dock grouping is folder-based: honour the captured group label; rows
    // without one (e.g. the root PDF report) stay at the root.
    relPath: file.group ? file.group + "/" + file.name : file.name,
    time: relativeTime(file.createdAt),
    size: typeof file.sizeBytes === "number" ? file.sizeBytes : undefined,
  }));
}

/** Right-dock TODO steps: fixture first, else the captured plan card's steps. */
function capturedTodoItems(session: CapturedBiomniSession | undefined, messages: ChatMessage[]): CapturedSessionTodo[] {
  if (session?.todo?.length) return session.todo;
  for (const message of messages) {
    const plan = capturedCardOf(message, "plan-approval");
    if (plan?.steps?.length) {
      return plan.steps.map((step, index) => ({
        id: `todo-` + index,
        label: step.label,
        state: step.state ?? "pending",
      }));
    }
  }
  return [];
}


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

export function normalizeTraceMessage(message: ChatMessage): TraceEvent[] {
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
  const sources = Array.isArray(message.traceEvents) && message.traceEvents.length
    ? message.traceEvents
    : Array.isArray(message.a1Events)
      ? (message.a1Events as unknown[])
      : [];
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
      push({ kind: "tool", round, name, args: traceStringifyArgs(raw.args ?? raw.arguments ?? raw.input), status });
    } else if (type === "tool_result" || type === "tool_results" || type === "tool_output") {
      push({
        kind: "tool_result",
        round,
        name: typeof raw.name === "string" ? raw.name : typeof raw.tool === "string" ? raw.tool : undefined,
        text: traceText(raw.text ?? raw.output ?? raw.result),
        isError: raw.isError === true || raw.error === true,
      });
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

/** Biomni-style visible thinking log: open while the turn is running, folded
 *  once the answer is in the transcript. */
function ThinkingLog({ steps, live = false }: { steps: ThinkingStep[]; live?: boolean }) {
  if (!steps.length) return null;
  return (
    <details
      open={live}
      className="mt-2 rounded-lg border border-border/70 bg-background/60 px-2.5 py-2"
    >
      <summary className="flex cursor-pointer select-none items-center gap-1.5 text-[11px] text-muted-foreground">
        <span>Thinking</span>
        <span className="tabular-nums">· {steps.length} steps</span>
      </summary>
      <div className="mt-2 space-y-2 border-t border-border/60 pt-2">
        {steps.map((step, i) => (
          <div key={`${step.round}-${i}`}>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
              Round {step.round + 1}
            </div>
            <div className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/90">
              {step.text}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}

/** Biomni-style transparent executor trace: token thinking is grouped per
 *  round, then rendered as a neutral sequence of step cards.
 *
 *  `defaultOpen` keeps the executor column readable at rest: the panel exists to
 *  show the trace, so folding it into a single summary line would leave the
 *  right column blank until the user clicks. The transcript never uses this
 *  view, so the trace stays out of the left column. */
function A1EventLog({
  events,
  live = false,
  defaultOpen = false,
}: {
  events: A1StreamEvent[];
  live?: boolean;
  /** 右侧执行器里默认展开整条轨迹：用户不必再点一次才能看到思考与代码。 */
  defaultOpen?: boolean;
}) {
  const groups = groupA1Events(events);
  const [copied, setCopied] = useState<number | null>(null);
  const [open, setOpen] = useState(live || defaultOpen);
  // A live turn must reveal itself even if the user folded the previous trace.
  useEffect(() => {
    if (live) setOpen(true);
  }, [live]);
  if (!groups.length) return null;
  const rounds = new Set(groups.map((group) => group.round)).size;
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="mt-2 rounded-lg border border-border/70 bg-card px-2.5 py-2"
    >
      <summary className="flex cursor-pointer select-none items-center gap-1.5 text-[11px] text-muted-foreground">
        <span
          aria-hidden="true"
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            live ? "animate-pulse bg-primary" : "bg-muted-foreground/40",
          )}
        />
        <span className="font-medium text-foreground/80"><T>{"A1 思考与执行"}</T></span>
        <span className="tabular-nums">· {groups.length} <T>{"段"}</T></span>
        <span className="tabular-nums">· {rounds} <T>{"轮"}</T></span>
      </summary>
      <div className="relative mt-2 border-t border-border/60 pt-2">
        <span aria-hidden="true" className="absolute bottom-2 left-[7px] top-3 w-px bg-border/70" />
        <ol className="space-y-2">
          {groups.map((group, i) => {
            const isThinking = group.kind === "thinking";
            // 轨迹里可能引用内核绝对路径；展示时统一改写为结果文件名（复制仍取原文）。
            const displayText = redactKernelPaths(group.text);
            const label = isThinking ? a1EventLabel("thinking") : group.label;
            const Icon = isThinking ? Brain
              : group.label === "执行代码" ? Code2
                : group.label === "观测结果" ? Eye
                  : group.label === "最终答案" ? CheckCircle2
                    : AlertTriangle;
            const isError = group.kind === "block" && group.label === "解析失败";
            return (
              <li key={`${group.round}-${i}`} className="relative pl-6">
                <span
                  className={cn(
                    "absolute left-0 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full border bg-card",
                    isError ? "border-destructive/40 text-destructive" : "border-border text-muted-foreground",
                    group.kind === "block" && group.label === "最终答案" && "text-primary",
                  )}
                >
                  <Icon className="h-2.5 w-2.5" aria-hidden="true" />
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={cn("text-[11px] font-medium", isError ? "text-destructive" : "text-foreground/80")}>
                    {label}
                  </span>
                  <span className="rounded border border-border/70 bg-muted/50 px-1 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                    <T>{"第"}</T>{group.round + 1} <T>{"轮"}</T></span>
                </div>
                {isThinking ? (
                  <details open={live} className="group mt-0.5">
                    <summary className="cursor-pointer select-none list-none text-xs text-muted-foreground [&::-webkit-details-marker]:hidden group-open:hidden">
                      <span className="line-clamp-1 block whitespace-pre-wrap break-words">{displayText}</span>
                    </summary>
                    <div className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/90">
                      {displayText}
                    </div>
                  </details>
                ) : group.label === "执行代码" ? (
                  <div className="mt-1 overflow-hidden rounded-md border border-border/70 bg-muted/50">
                    <div className="flex items-center justify-between border-b border-border/60 px-2 py-1">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">python</span>
                      <button
                        type="button"
                        aria-label="复制代码"
                        onClick={() => {
                          const write = navigator.clipboard?.writeText(group.text);
                          if (!write) return;
                          void write
                            .then(() => {
                              setCopied(i);
                              window.setTimeout(() => setCopied((v) => (v === i ? null : v)), 1500);
                            })
                            .catch(() => undefined);
                        }}
                        className="rounded p-1 text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                      >
                        {copied === i ? (
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    <pre className="m-0 max-h-64 overflow-auto whitespace-pre bg-transparent p-2 font-mono text-[11px] leading-relaxed text-foreground">
                      {displayText}
                    </pre>
                  </div>
                ) : group.label === "观测结果" ? (
                  <details open={live} className="mt-1 rounded-md border border-border/70 bg-muted/40">
                    <summary className="cursor-pointer select-none px-2 py-1 text-[11px] text-muted-foreground">
                      <T>{"输出"}</T></summary>
                    <pre className="m-0 max-h-48 overflow-auto whitespace-pre-wrap break-words border-t border-border/60 p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
                      {displayText}
                    </pre>
                  </details>
                ) : group.label === "最终答案" ? (
                  <div className="mt-1 rounded-md border border-primary/30 bg-primary/5 p-2 text-xs leading-relaxed text-foreground">
                    {displayText}
                  </div>
                ) : (
                  <div className="mt-1 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs leading-relaxed text-destructive">
                    {displayText}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </details>
  );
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
  const summary = planTraceSummary(events);
  if (!summary.steps) return null;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={open ? "biomni-executor" : undefined}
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
          <span className="text-[11px] font-medium text-foreground/80">Planning</span>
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
        {open ? "Hide traces" : "Show traces"}
        <ChevronRight className={cn("h-3 w-3 transition-transform", open && "rotate-90")} aria-hidden="true" />
      </span>
    </button>
  );
}

/** Right-hand Biomni executor column: the full strict A1 trace for the turn the
 *  user opened from its plan/trace card (live events win while a turn runs). */
function BiomniExecutorPanel({
  liveEvents,
  persisted,
  sending,
  onClose,
}: {
  liveEvents: A1StreamEvent[];
  persisted?: ChatMessage;
  sending: boolean;
  onClose: () => void;
}) {
  const events = liveEvents.length ? liveEvents : persisted?.a1Events ?? [];
  const live = liveEvents.length > 0;
  const active = live || sending;
  return (
    <div id="biomni-executor" className="flex h-full min-h-0 flex-col bg-background">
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
            })}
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

/* ---------------------------------------------------------------- *
 * 澄清卡：纯函数（浏览器与测试共用，不依赖 React / DOM）
 * ---------------------------------------------------------------- */

/** 从助手消息的 `cards` 里取出唯一的澄清卡；损坏/畸形 payload 一律返回 null。 */
export function clarificationCardFromCards(cards: unknown): ClarificationCard | null {
  if (!Array.isArray(cards)) return null;
  for (const entry of cards) {
    const card = parseClarificationCard(entry);
    if (card) return card;
  }
  return null;
}

/** 生成一次提交的稳定标识（同一卡重试复用同一 id，幂等由服务端保证）。 */
export function newClarificationSubmissionId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof cryptoApi?.randomUUID === "function") {
    const uuid = cryptoApi.randomUUID();
    if (uuid) return uuid;
  }
  return `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** 按服务端共享契约校验并构造提交；不合法返回 null（不发明协议）。 */
export function buildClarificationSubmission(
  card: ClarificationCard,
  answers: ClarificationAnswer[],
  submissionId: string,
): ClarificationSubmission | null {
  const validation = validateClarificationSubmission(card, {
    cardId: card.id,
    submissionId,
    answers,
  });
  return validation.ok ? validation.submission : null;
}

/** 是否已答完所有必答题（复用共享契约校验，含选项合法性）。 */
export function clarificationAnswersComplete(card: ClarificationCard, answers: ClarificationAnswer[]): boolean {
  return buildClarificationSubmission(card, answers, newClarificationSubmissionId()) !== null;
}

export type ClarificationUiStatus = "none" | "pending" | "processing" | "submitted" | "superseded";

/** 服务端派生状态 → UI 状态；未知状态当作无状态（不猜测）。 */
export function clarificationUiStatus(state?: ClarificationState): ClarificationUiStatus {
  if (!state) return "none";
  if (
    state.status === "pending" ||
    state.status === "processing" ||
    state.status === "submitted" ||
    state.status === "superseded"
  ) {
    return state.status;
  }
  return "none";
}

/** 只读展示：题目标题 + 已选选项文案 + 自定义文本。 */
export function clarificationAnswerSummary(
  card: ClarificationCard,
  answers: ClarificationAnswer[],
): { questionId: string; title: string; value: string }[] {
  const out: { questionId: string; title: string; value: string }[] = [];
  for (const question of card.questions) {
    const answer = answers.find((entry) => entry.questionId === question.id);
    if (!answer) continue;
    const chosen = question.options
      .filter((option) => answer.optionIds.includes(option.id))
      .map((option) => option.label);
    const text = (answer.text ?? "").trim();
    const parts = [...chosen, ...(text ? [text] : [])];
    if (parts.length) out.push({ questionId: question.id, title: question.title, value: parts.join("、") });
  }
  return out;
}

/** 后端错误信封 → 可读文案；缺 message 时按 code 兜底。 */
export function clarificationErrorMessage(body: unknown): string {
  if (body && typeof body === "object") {
    const record = body as { message?: unknown; code?: unknown };
    if (typeof record.message === "string" && record.message.trim()) return record.message;
    if (typeof record.code === "string") {
      const fallback: Record<string, string> = {
        clarification_invalid: "澄清回答格式不合法。",
        clarification_not_found: "会话或澄清卡不存在或无权访问。",
        clarification_superseded: "该澄清卡已过期或已被新主题替代。",
        clarification_conflict: "该澄清卡已提交或回答与已保存内容冲突。",
        clarification_processing: "该澄清回答正在处理中，请稍后重试。",
        clarification_failed: "澄清回答处理失败，可重试。",
        [CLARIFICATION_DISABLED_CODE]: CLARIFICATION_DISABLED_MESSAGE,
      };
      if (fallback[record.code]) return fallback[record.code];
    }
  }
  return "提交失败，请稍后重试。";
}

const TIPS: MessageKey[] = ["chat.tip1", "chat.tip2", "chat.tip3"];

/** 各分区的空态文案，取自平台 i18n（taskView 段）原文。 */
const PANEL_EMPTY: Record<
  LayoutPanelKey,
  { titleKey: MessageKey; hintKey: MessageKey }
> = {
  todo: { titleKey: "panel.emptyTodo", hintKey: "panel.emptyTodoHint" },
  results: { titleKey: "panel.emptyResults", hintKey: "panel.emptyResultsHint" },
  compute: { titleKey: "panel.emptyCompute", hintKey: "panel.emptyComputeHint" },
  notes: { titleKey: "panel.emptyNotes", hintKey: "panel.emptyNotesHint" },
};

const PANEL_LABEL: Record<LayoutPanelKey, MessageKey> = {
  todo: "panel.todo",
  results: "panel.results",
  compute: "panel.compute",
  notes: "panel.notes",
};

/** 计算面板的四个页签（对应平台文档里的 machines/background/jobs/runs）。 */
const COMPUTE_TABS = [
  { key: "machines", labelKey: "compute.machines", count: 1 },
  { key: "background", labelKey: "compute.background", count: 0 },
  { key: "jobs", labelKey: "compute.jobs", count: 0 },
  { key: "runs", labelKey: "compute.runs", count: 0 },
] as const;

type ComputeTabKey = (typeof COMPUTE_TABS)[number]["key"];

/** 计算标题旁「?」的资源说明浮层 —— 文案取自平台 tooltip 原文。 */
function ComputeHelpPopover({
  anchor,
  onClose,
}: {
  anchor: AnchorBox;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="tooltip"
        id="compute-help"
        onMouseLeave={onClose}
        className="z-50 w-[280px] rounded-md border bg-popover p-3 text-xs leading-relaxed text-popover-foreground shadow-md"
        style={{
          position: "fixed",
          top: anchor.top + anchor.height + 6,
          left: Math.max(8, anchor.left + anchor.width - 280),
        }}
      >
        <p className="mb-2 font-medium">{t("compute.helpTitle")}</p>
        <ul className="space-y-1.5">
          <li>
            <span className="font-semibold">{t("compute.helpMachines")}</span>{" "}
            {t("compute.helpMachinesDesc")}
          </li>
          <li>
            <span className="font-semibold">{t("compute.helpBackground")}</span>{" "}
            {t("compute.helpBackgroundDesc")}
          </li>
          <li>
            <span className="font-semibold">{t("compute.helpJobs")}</span>{" "}
            {t("compute.helpJobsDesc")}
          </li>
          <li>
            <span className="font-semibold">{t("compute.helpRuns")}</span>{" "}
            {t("compute.helpRunsDesc")}
          </li>
        </ul>
        <p className="mt-2 text-muted-foreground">{t("compute.helpNote")}</p>
      </div>
    </div>
  );
}

export type PanelLoadState = { status: "loading" | "ready" | "error"; error: string | null };

/** 计算面板里的一行作业：只取列表需要的字段，畸形项直接丢弃。 */
export type ComputeJob = {
  id: string;
  status: string;
  planId: string;
  pipelineId?: string;
  cpus?: number;
  timeSec?: number;
  startedAt?: string;
  endedAt?: string;
  logTail?: string;
  error?: string;
};

export function computeJobsFromPayload(payload: unknown): ComputeJob[] {
  if (!payload || typeof payload !== "object") return [];
  const jobs = (payload as { jobs?: unknown }).jobs;
  if (!Array.isArray(jobs)) return [];
  const out: ComputeJob[] = [];
  for (const raw of jobs) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id) continue;
    const job: ComputeJob = {
      id: row.id,
      status: typeof row.status === "string" && row.status ? row.status : "unknown",
      planId: typeof row.planId === "string" ? row.planId : "",
    };
    if (typeof row.pipelineId === "string" && row.pipelineId) job.pipelineId = row.pipelineId;
    if (typeof row.cpus === "number") job.cpus = row.cpus;
    if (typeof row.timeSec === "number") job.timeSec = row.timeSec;
    if (typeof row.startedAt === "string") job.startedAt = row.startedAt;
    if (typeof row.endedAt === "string") job.endedAt = row.endedAt;
    if (typeof row.logTail === "string") job.logTail = row.logTail;
    if (typeof row.error === "string") job.error = row.error;
    out.push(job);
  }
  return out;
}

function jobStatusLabel(t: ReturnType<typeof useI18n>["t"], status: string): string {
  const key: Record<string, MessageKey> = {
    queued: "compute.statusQueued",
    running: "compute.statusRunning",
    completed: "compute.statusCompleted",
    succeeded: "compute.statusCompleted",
    failed: "compute.statusFailed",
    cancelled: "compute.statusCancelled",
    paused: "compute.statusPaused",
  };
  return key[status] ? t(key[status]) : status;
}

function computeJobDetail(job: ComputeJob): string {
  const parts: string[] = [];
  if (job.cpus) parts.push(job.cpus + " CPU");
  if (job.timeSec) parts.push(job.timeSec + "s");
  if (job.startedAt) {
    const start = Date.parse(job.startedAt);
    const end = job.endedAt ? Date.parse(job.endedAt) : Date.now();
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      const seconds = Math.round((end - start) / 1000);
      parts.push(seconds < 60 ? seconds + "s" : Math.round(seconds / 60) + "m");
    }
  }
  return parts.join(" · ");
}

function ComputePanelBody({
  jobs,
  state,
  onRetry,
}: {
  jobs: ComputeJob[];
  state: PanelLoadState;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<ComputeTabKey>("machines");
  const [openJob, setOpenJob] = useState<string | null>(null);
  const [postmortem, setPostmortem] = useState<{ id: string; text: string } | null>(null);
  const phase = panelViewState({
    loading: state.status === "loading",
    error: state.status === "error" ? state.error ?? "error" : null,
    count: jobs.length,
  });
  const emptyTab =
    tab === "background"
      ? { title: t("compute.emptyBackground"), hint: t("compute.emptyBackgroundHint") }
      : tab === "jobs"
        ? { title: t("compute.emptyJobs"), hint: t("compute.emptyJobsHint") }
        : { title: t("compute.emptyRuns"), hint: t("compute.emptyRunsHint") };

  return (
    <div className="flex min-h-0 flex-1 flex-col text-left">
      <div className="flex flex-shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border/60 px-2 py-1">
        {COMPUTE_TABS.map((tabItem) => {
          const count = tabItem.key === "jobs" ? jobs.length : tabItem.count;
          return (
            <button
              key={tabItem.key}
              type="button"
              onClick={() => setTab(tabItem.key)}
              className={cn(
                "inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs transition-colors",
                tab === tabItem.key
                  ? "bg-input font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent",
              )}
            >
              {t(tabItem.labelKey)}
              <span className="text-[10px] text-muted-foreground/70">{count}</span>
            </button>
          );
        })}
      </div>
      {tab === "jobs" ? (
        <div className="flex flex-shrink-0 items-center gap-3 border-b border-border/50 px-3 py-1.5 text-[11px] text-muted-foreground">
          <span><T>{"作业限制"}</T></span>
          <span><T>{"GPU 作业: 0/1"}</T></span>
          <span><T>{"CPU 作业: 0/3"}</T></span>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col">
        {phase === "loading" ? (
          <PanelStateView
            state="loading"
            title={t("compute.loading")}
            hint={t("panel.loadingHint")}
          />
        ) : phase === "error" ? (
          <PanelStateView
            state="error"
            title={t("compute.loadFailed")}
            hint={t("panel.loadFailedHint")}
            detail={state.error}
            retryLabel={t("panel.retry")}
            onRetry={onRetry}
          />
        ) : tab === "machines" ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            <div className="flex items-center gap-2 rounded px-2 py-1.5 text-sm transition-colors hover:bg-muted/50">
              <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-muted-foreground/50" />
              <span className="min-w-0 flex-1 truncate">worker-0</span>
              <span className="flex-shrink-0 text-xs text-muted-foreground">{t("compute.idle")}</span>
            </div>
          </div>
        ) : jobs.length > 0 ? (
          <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
            {jobs.map((job) => {
              const canStop = ["queued", "running", "submitting", "staging"].includes(job.status);
              return (
              <li key={job.id} className="rounded text-sm transition-colors hover:bg-muted/50">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setOpenJob((value) => (value === job.id ? null : job.id))}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") setOpenJob((value) => (value === job.id ? null : job.id));
                  }}
                  className="flex cursor-pointer items-center gap-2 px-2 py-1.5"
                >
                  <span
                    className={cn(
                      "h-1.5 w-1.5 flex-shrink-0 rounded-full",
                      job.status === "failed"
                        ? "bg-destructive"
                        : job.status === "running"
                          ? "bg-primary"
                          : "bg-muted-foreground/50",
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate" title={job.error || job.logTail || job.planId || job.id}>{job.planId || job.pipelineId || job.id}</span>
                  {computeJobDetail(job) ? <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{computeJobDetail(job)}</span> : null}
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {jobStatusLabel(t, job.status)}
                  </span>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      void fetch(`/api/jobs/${encodeURIComponent(job.id)}/postmortem`, { headers: authHeaders() })
                        .then(async (response) => {
                          const body = await response.text();
                          let text = body;
                          try {
                            text = JSON.stringify(JSON.parse(body), null, 2);
                          } catch {
                            /* keep the raw body */
                          }
                          setPostmortem({ id: job.id, text });
                        })
                        .catch(() => setPostmortem({ id: job.id, text: "轨迹读取失败" }));
                    }}
                    className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent"
                  >
                    <T>{"轨迹"}</T></button>
                  {!canStop && ["completed", "failed", "cancelled", "settled"].includes(job.status) ? (
                    <a
                      href={`/api/jobs/${encodeURIComponent(job.id)}/download`}
                      onClick={(event) => event.stopPropagation()}
                      className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent"
                    >
                      <T>{"下载"}</T></a>
                  ) : null}
                  {canStop ? (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void fetch(`/api/jobs/${encodeURIComponent(job.id)}`, { method: "DELETE", headers: authHeaders() }).then(() => window.location.reload());
                      }}
                      className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent"
                    >
                      <T>{"停止"}</T></button>
                  ) : null}
                </div>
                {openJob === job.id ? (
                  <pre className="max-h-40 overflow-auto border-t border-border/40 bg-muted/20 px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    {job.logTail || job.error || "暂无日志输出"}
                  </pre>
                ) : null}
                {postmortem?.id === job.id ? (
                  <pre className="max-h-56 overflow-auto border-t border-border/40 bg-muted/10 px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    {postmortem.text}
                  </pre>
                ) : null}
              </li>
            );})}
          </ul>
        ) : (
          <PanelStateView state="empty" title={emptyTab.title} hint={emptyTab.hint} image="/molecule.png" />
        )}
      </div>
    </div>
  );
}

/** 结果区里的一个文件（取自 /api/projects 的 files[]）。 */
type ResultFile = import("@/lib/workbench/run-results").ResultFile;

/**
 * 结果区只展示项目内的相对路径：去掉 user/project 前缀、上传目录 in/，以及任务产物
 * 的 out/<conversationId>/ 前缀（会话 id 对用户没有意义）。
 */
function displayProjectPath(relPath: string, conversationId?: string): string {
  const parts = (relPath || "").replace(/\\/g, "/").split("/").filter(Boolean);
  const local = parts.length > 2 ? parts.slice(2) : parts;
  if (local[0] === "in") return local.slice(1).join("/");
  if (local[0] === "out" && local.length > 2) {
    const scoped = conversationId && local[1] === conversationId;
    return local.slice(scoped ? 2 : 1).join("/");
  }
  return local.join("/");
}

function projectFileHref(userId: string, relPath: string): string | undefined {
  // relPath already starts with <userId>/<projectId>; adding another userId
  // produced /api/files/<user>/<user>/... which the download route cannot match.
  return apiFilesHref(userId, relPath);
}

/** 按 relPath 首段分组：首段之后还有内容的算"文件夹"，只有一段的算根目录文件。 */
function splitFolders(files: ResultFile[]) {
  const root: ResultFile[] = [];
  const map = new Map<string, ResultFile[]>();
  for (const f of files) {
    const segs = (f.relPath || f.name).replace(/\\/g, "/").split("/").filter(Boolean);
    if (segs.length > 1) {
      const dir = segs[0];
      const list = map.get(dir);
      if (list) list.push(f);
      else map.set(dir, [f]);
    } else {
      root.push(f);
    }
  }
  const folders = [...map.entries()]
    .map(([name, list]) => ({ name, files: list }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { root, folders };
}

/** 笔记按会话隔离存在浏览器里；键必须可预测，测试也用它。 */
export function notesStorageKey(conversationId: string): string {
  return `bioagent.notes.${encodeURIComponent(conversationId)}`;
}

export function readStoredNote(
  storage: { getItem(key: string): string | null },
  key: string,
): string {
  const raw = storage.getItem(key);
  return typeof raw === "string" ? raw : "";
}

/**
 * 笔记分区：本地持久化（不经过后端），但同样按 capture 的
 * loading / empty / error + retry 呈现。保存失败时保留文本并提供重试。
 */
function NotesPanelBody({ conversationId }: { conversationId: string }) {
  const { t } = useI18n();
  const key = notesStorageKey(conversationId);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [loadToken, setLoadToken] = useState(0);
  const [saveToken, setSaveToken] = useState(0);
  const lastSaved = useRef("");
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    // 读取本身是同步的，但放到宏任务里既避免在 effect 体内同步 setState，
    // 又让首帧稳定显示 loading（capture 的载入态）。
    const timer = window.setTimeout(() => {
      try {
        const raw = readStoredNote(window.localStorage, key);
        lastSaved.current = raw;
        setText(raw);
        setState("ready");
      } catch {
        setState("error");
      }
    }, 0);
    return () => {
      alive.current = false;
      window.clearTimeout(timer);
    };
  }, [key, loadToken]);

  useEffect(() => {
    if (state !== "ready") return;
    if (text === lastSaved.current) return;
    setSaving(true);
    setSaved(false);
    setSaveError(false);
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(key, text);
        lastSaved.current = text;
        if (!alive.current) return;
        setSaving(false);
        setSaved(true);
      } catch {
        if (!alive.current) return;
        setSaving(false);
        setSaveError(true);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [text, state, key, saveToken]);

  if (state === "loading") {
    return <PanelStateView state="loading" title={t("panel.loading")} hint={t("panel.loadingHint")} />;
  }
  if (state === "error") {
    return (
      <PanelStateView
        state="error"
        title={t("panel.loadFailed", { label: t("panel.notes") })}
        hint={t("panel.loadFailedHint")}
        retryLabel={t("panel.retry")}
        onRetry={() => {
          setState("loading");
          setSaveError(false);
          setSaved(false);
          setLoadToken((v) => v + 1);
        }}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {text.trim() ? null : (
        <div data-panel-state="empty" className="px-3 pb-1 pt-3 text-center">
          <img src="/wet_lab.png" alt="No notes" className="mx-auto mb-3 h-24 w-24 object-contain opacity-50" />
          <p className="text-sm text-foreground">{t("panel.emptyNotes")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground/70">{t("panel.emptyNotesHint")}</p>
        </div>
      )}
      <label className="sr-only" htmlFor={`notes-${conversationId}`}>
        {t("panel.myNotes")}
      </label>
      <textarea
        id={`notes-${conversationId}`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={t("panel.emptyNotesHint")}
        className="m-2 mt-1 min-h-[88px] flex-1 resize-none rounded-md border border-border bg-muted/30 p-2 text-sm leading-relaxed outline-none transition-colors placeholder:text-muted-foreground focus:ring-1 focus:ring-ring"
      />
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-[22px] items-center justify-end gap-2 px-3 pb-2 text-[11px] text-muted-foreground"
      >
        {saveError ? (
          <>
            <span className="text-destructive">{t("panel.notesSaveFailed")}</span>
            <button
              type="button"
              onClick={() => setSaveToken((v) => v + 1)}
              className="underline underline-offset-4"
            >
              {t("panel.retry")}
            </button>
          </>
        ) : saving ? (
          <span>{t("panel.saving")}</span>
        ) : saved ? (
          <span>{t("panel.saved")}</span>
        ) : null}
      </div>
    </div>
  );
}

/** 列表视图：平铺所有文件。 */
function formatFileSize(bytes?: number): string {
  if (typeof bytes !== "number" || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return (unit === 0 ? value.toFixed(0) : value.toFixed(value >= 10 ? 0 : 1)) + " " + units[unit];
}

function ResultsList({
  files,
  userId,
  onDelete,
  onPreview,
}: {
  files: ResultFile[];
  userId: string;
  onDelete: (f: ResultFile) => void;
  onPreview: (f: ResultFile) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
      <div className="space-y-0.5 text-left">
        {files.map((f) => (
          <div
            key={f.id || f.relPath || f.name}
            className="group flex min-w-0 items-center gap-2 rounded px-2 py-1.5 text-sm text-foreground transition-colors hover:bg-muted/50"
          >
            <FileText className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
            <button
              type="button"
              onClick={() => { if (!isCapturedResultFile(f)) onPreview(f); }}
              title={isCapturedResultFile(f) ? "Captured metadata only" : t("common.preview", { name: f.name })}
              className="min-w-0 flex-1 truncate text-left transition-colors hover:text-primary"
            >
              {f.name}
            </button>
            <span className="flex-shrink-0 text-xs tabular-nums text-muted-foreground group-hover:hidden">
              {formatFileSize(f.size)}
            </span>
            <span className="flex-shrink-0 text-xs text-muted-foreground group-hover:hidden">
              {f.time}
            </span>
            <span className="hidden flex-shrink-0 items-center gap-0.5 group-hover:flex">
              <FileAction
                label={t("panel.downloadFile", { name: f.name })}
                userId={userId}
                file={f}
                kind="download"
              />
              <FileAction
                label={t("panel.deleteFile", { name: f.name })}
                userId={userId}
                file={f}
                kind="delete"
                onDelete={onDelete}
              />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function FileAction({
  label,
  kind,
  userId,
  file,
  onDelete,
}: {
  label: string;
  kind: "download" | "delete";
  userId: string;
  file: ResultFile;
  onDelete?: (f: ResultFile) => void;
}) {
  const cls =
    "inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";
  // Captured metadata-only rows have no byte source: never fake download/delete.
  if (isCapturedResultFile(file)) return null;
  if (kind === "download") {
    // Prefer the server-provided href; for a project file the canonical URL is
    // built from relPath alone (it already carries the user prefix).
    const href = file.href || apiFilesHref(userId, file.relPath || file.name) || "";
    return (
      <a
        href={href || undefined}
        download
        title={label}
        aria-label={label}
        className={cn(cls, !href && "pointer-events-none opacity-40")}
      >
        <Download className="h-3 w-3" />
      </a>
    );
  }
  return (
    <button type="button" onClick={() => onDelete?.(file)} title={label} aria-label={label} className={cls}>
      <Trash2 className="h-3 w-3" />
    </button>
  );
}

/**
 * 分栏视图：左列文件夹、右列该文件夹内的文件。
 * 点文件夹 → 顶部出现 🏠 › 文件夹名 面包屑，右列换成该目录内容；
 * 点面包屑的房子回到根目录。对应平台结果区"打开文件夹"后的页面。
 */
/**
 * 结果区「下载全部」菜单：打包 ZIP + 复制文件清单。
 * 逐个文件下载在文件多时会被浏览器拦截，这里改为服务端打包。
 */
function DownloadAllMenu({ files }: { files: ResultFile[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function downloadZip() {
    if (files.length === 0) {
      setError(t("panel.zipEmpty"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/files/archive", {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json" },
        body: JSON.stringify({ paths: files.map((file) => file.relPath || file.name) }),
      });
      if (!response.ok) throw new Error(`archive_${response.status}`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "results.zip";
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setOpen(false);
    } catch {
      setError(t("panel.zipFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function copyList() {
    try {
      await navigator.clipboard.writeText(files.map((file) => file.relPath || file.name).join("\n"));
      setOpen(false);
    } catch {
      setError(t("panel.zipFailed"));
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("panel.downloadZip")}
        aria-label={t("panel.downloadZip")}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Download className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-1 w-64 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void downloadZip()}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" />
            {busy ? t("panel.zipPreparing") : t("panel.downloadZipAll", { count: files.length })}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => void copyList()}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
          >
            <Copy className="h-3.5 w-3.5" />
            {t("panel.copyFileList")}
          </button>
          {error && (
            <p role="alert" className="px-2 py-1 text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function ResultsGrid({
  files,
  userId,
  onDelete,
  onPreview,
}: {
  files: ResultFile[];
  userId: string;
  onDelete: (f: ResultFile) => void;
  onPreview: (f: ResultFile) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {files.map((f) => (
          <div
            key={f.id || f.relPath || f.name}
            className="group flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background p-2 text-left"
          >
            <button
              type="button"
              onClick={() => onPreview(f)}
              title={t("common.preview", { name: f.name })}
              className="flex min-h-[58px] min-w-0 items-center justify-center rounded-md bg-muted/40 text-muted-foreground transition-colors hover:text-foreground"
            >
              <FileText className="h-6 w-6" />
            </button>
            <div className="min-w-0">
              <button
                type="button"
                onClick={() => onPreview(f)}
                className="block w-full truncate text-left text-xs font-medium text-foreground hover:text-primary"
                title={f.name}
              >
                {f.name}
              </button>
              <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{f.time}</span>
            </div>
            <div className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
              <FileAction label={t("panel.downloadFile", { name: f.name })} userId={userId} file={f} kind="download" />
              <FileAction label={t("panel.deleteFile", { name: f.name })} userId={userId} file={f} kind="delete" onDelete={onDelete} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ResultsColumns({
  files,
  userId,
  onDelete,
  onPreview,
}: {
  files: ResultFile[];
  userId: string;
  onDelete: (f: ResultFile) => void;
  onPreview: (f: ResultFile) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const { t } = useI18n();
  // 文件夹列宽度：平台实测 min-w-[100px] max-w-[180px]，中间可拖
  const col = useDragWidth(140, 100, 180);
  const { root, folders } = useMemo(() => splitFolders(files), [files]);
  const active = open && folders.some((f) => f.name === open) ? open : null;
  const rightFiles = active ? (folders.find((f) => f.name === active)?.files ?? []) : root;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 面包屑 */}
      <div className="flex flex-shrink-0 items-center gap-1 border-b border-border/50 px-2 py-1 text-xs text-muted-foreground">
        <button
          type="button"
          onClick={() => setOpen(null)}
          aria-label={t("panel.returnRoot")}
          title={t("panel.returnRoot")}
          className="inline-flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-accent hover:text-foreground"
        >
          <House className="h-3 w-3" />
        </button>
        {active && (
          <>
            <ChevronRight className="h-3 w-3 flex-shrink-0" />
            <span className="min-w-0 truncate text-foreground">{active}</span>
          </>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        {/* 左列：文件夹 */}
        <div
          className="flex-shrink-0 overflow-y-auto py-1"
          style={{ width: col.width }}
        >
          {folders.length === 0 ? (
            <p className="px-2 py-3 text-[11px] text-muted-foreground/70">{t("panel.noFolders")}</p>
          ) : (
            folders.map((d) => {
              const on = d.name === active;
              return (
                <button
                  key={d.name}
                  type="button"
                  onClick={() => setOpen(on ? null : d.name)}
                  aria-pressed={on}
                  className={cn(
                    "flex w-full min-w-0 items-center gap-1.5 px-2 py-1 text-left text-xs transition-colors",
                    on ? "bg-accent text-foreground" : "text-foreground hover:bg-muted/50",
                  )}
                >
                  <Folder className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-medium">{d.name}</span>
                  <span className="flex-shrink-0 text-[11px] text-muted-foreground">
                    {d.files.length}
                  </span>
                  <ChevronRight
                    className={cn(
                      "h-3 w-3 flex-shrink-0 text-muted-foreground transition-transform",
                      on && "rotate-90",
                    )}
                  />
                </button>
              );
            })
          )}
        </div>

        {/* 可拖拽分隔条 */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("panel.resizeFolderCol")}
          onPointerDown={col.onPointerDown}
          className="relative w-2 flex-shrink-0 cursor-col-resize transition-colors hover:bg-primary/50"
        >
          <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border" />
        </div>

        {/* 右列：文件 */}
        <div className="min-w-0 flex-1 overflow-y-auto py-1">
          {rightFiles.length === 0 ? (
            <p className="px-2 py-3 text-[11px] text-muted-foreground/70">
              {active ? t("panel.folderEmpty") : t("panel.rootEmpty")}
            </p>
          ) : (
            rightFiles.map((f) => (
              <div
                key={f.id || f.relPath || f.name}
                className="group flex min-w-0 items-center gap-1.5 px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted/50"
              >
                <FileText className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                <button
                  type="button"
                  onClick={() => onPreview(f)}
                  title={t("common.preview", { name: f.name })}
                  className="min-w-0 flex-1 truncate text-left transition-colors hover:text-primary"
                >
                  {f.name}
                </button>
                <FileAction
                  label={t("panel.downloadFile", { name: f.name })}
                  userId={userId}
                  file={f}
                  kind="download"
                />
                <FileAction
                  label={t("panel.deleteFile", { name: f.name })}
                  userId={userId}
                  file={f}
                  kind="delete"
                  onDelete={onDelete}
                />
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/** 搜索紧接标题工具栏；计数保留给辅助技术，不再单独占一行。 */
function ResultsFilter({
  filter,
  onFilter,
  count,
}: {
  filter: string;
  onFilter: (v: string) => void;
  count: number;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="flex-shrink-0 px-2 py-1.5">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
          <input
            value={filter}
            onChange={(e) => onFilter(e.target.value)}
            placeholder={t("panel.filterFiles")}
            aria-label={t("panel.filterFiles")}
            className="h-7 w-full rounded border border-border bg-muted/50 pl-7 pr-7 text-xs outline-none transition-colors placeholder:text-muted-foreground focus:ring-1 focus:ring-ring"
          />
          {filter && (
            <button
              type="button"
              onClick={() => onFilter("")}
              aria-label={t("panel.clearFilter")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <div className="sr-only" role="status" aria-live="polite">
          <span className="truncate">{t("panel.totalCount", { count })}</span>
        </div>
      </div>
    </>
  );
}

// localStorage is an external store: the server snapshot stays muted during
// hydration and subscribers see both same-tab and cross-tab changes.
let mutedFallback = true;
let mutedStorageFailed = false;
function getMuted(): boolean {
  if (mutedStorageFailed) return mutedFallback;
  try { const raw = window.localStorage.getItem("bioagent.compute.muted"); return raw === null ? mutedFallback : raw === "1"; }
  catch { return mutedFallback; }
}
function subscribeMuted(notify: () => void): () => void {
  window.addEventListener("storage", notify);
  window.addEventListener("bioagent-muted-change", notify);
  return () => { window.removeEventListener("storage", notify); window.removeEventListener("bioagent-muted-change", notify); };
}

/**
 * 右侧单个分区 —— 除首个外都可上下拖拽调高（高度记在 localStorage）。
 * 首个分区 flex-1，自动吃掉剩余空间。
 */
export function DockPanel({
  index,
  panelKey,
  files,
  userId,
  empty,
  conversationId,
  todoState,
  todoItems = [],
  resultsState,
  defaultCollapsed = false,
  equalSplit = false,
  computeState,
  jobs,
  onRetryTodo,
  onRetryResults,
  onRetryCompute,
  onDeleteFile,
  onPreviewFile,
  onRefresh,
  onClose,
}: {
  index: number;
  panelKey: LayoutPanelKey;
  files: ResultFile[];
  userId: string;
  empty: { titleKey: MessageKey; hintKey: MessageKey };
  conversationId: string;
  todoState: PanelLoadState;
  /** Captured TODO steps (fixture) render in place of the empty state. */
  todoItems?: CapturedSessionTodo[];
  resultsState: PanelLoadState;
  /** Start minimized to a single header row (captured 计算/笔记 state). */
  defaultCollapsed?: boolean;
  /** Captured dock splits 待办/结果 into equal halves (no fixed result height). */
  equalSplit?: boolean;
  computeState: PanelLoadState;
  jobs: ComputeJob[];
  onRetryTodo: () => void;
  onRetryResults: () => void;
  onRetryCompute: () => void;
  onDeleteFile: (f: ResultFile) => void;
  onPreviewFile: (f: ResultFile) => void;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const label = t(PANEL_LABEL[panelKey]);
  const first = index === 0;
  const drag = useDragHeight(220, 90, 720, `bioagent.dock.${panelKey}`);
  const [filter, setFilter] = useState("");
  const [sortAsc, setSortAsc] = useState(false);
  const [sortKey, setSortKey] = useState<"time" | "size" | "name">("time");
  const [sortOpen, setSortOpen] = useState(false);
  const [view, setView] = useState<"list" | "columns" | "grid">("columns");
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };
  /** 标题栏下箭头：最小化到只剩标题条 */
  const [collapsed, setCollapsed] = useState(Boolean(defaultCollapsed));
  const isResults = panelKey === "results";

  // 计算标题旁的「?」说明浮层与「通知」静音开关
  const [helpAnchor, setHelpAnchor] = useState<AnchorBox | null>(null);
  const muted = useSyncExternalStore(subscribeMuted, getMuted, () => true);
  const toggleMute = () => {
    const next = !getMuted();
    mutedFallback = next;
    try { window.localStorage.setItem("bioagent.compute.muted", next ? "1" : "0"); mutedStorageFailed = false; } catch { mutedStorageFailed = true; }
    window.dispatchEvent(new window.Event("bioagent-muted-change"));
  };
  const showHelp = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setHelpAnchor({ top: r.top, left: r.left, width: r.width, height: r.height });
  };

  const shown = useMemo(() => {
    const k = filter.trim().toLowerCase();
    const list = k
      ? files.filter((f) => f.name.toLowerCase().includes(k) || f.relPath.toLowerCase().includes(k))
      : files.slice();
    if (sortKey === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sortKey === "size") list.sort((a, b) => (a.size ?? 0) - (b.size ?? 0));
    return sortAsc ? list : list.reverse();
  }, [files, filter, sortAsc, sortKey]);

  return (
    <>
      {!first && !collapsed && (
        <HResizer
          label={t("panel.resizeArea", { label })}
          dragging={drag.active}
          onPointerDown={drag.onPointerDown}
          onKeyDown={drag.onKeyDown}
        />
      )}
      <div
        className={cn(
          "flex min-h-0 flex-col overflow-hidden",
          collapsed
            ? "shrink-0"
            : equalSplit || first
              ? "flex-1"
              : "shrink",
          !collapsed && "min-h-[110px]",
        )}
        style={
          collapsed
            ? { height: 40 }
            : equalSplit || first
              ? undefined
              : { height: Math.max(drag.height, 110) }
        }
      >
        <SectionBar
          title={label}
          className={isResults ? "gap-1 px-2 [&>div]:shrink-0 [&>div:first-child_button]:px-0 [&>div:first-child_span]:text-xs [&>div:last-child]:gap-0" : undefined}
          collapsed={collapsed}
          onToggle={() => setCollapsed((v) => !v)}
          right={
            <>
              {isResults && (
                <>
                  <button
                    type="button"
                    title={t("common.refresh")}
                    aria-label={t("common.refresh")}
                    aria-busy={refreshing}
                    disabled={refreshing}
                    onClick={() => void refresh()}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                  >
                    <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
                  </button>
                  <div className="flex items-center rounded-md bg-muted p-0.5">
                    {(["list", "columns", "grid"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        title={t(mode === "list" ? "panel.listView" : mode === "columns" ? "panel.columnsView" : "panel.gridView")}
                        aria-label={t(mode === "list" ? "panel.listView" : mode === "columns" ? "panel.columnsView" : "panel.gridView")}
                        aria-pressed={view === mode}
                        onClick={() => setView(mode)}
                        className={cn(
                          "inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                          view === mode && "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground",
                        )}
                      >
                        {mode === "list" ? (
                          <List className="h-3.5 w-3.5" />
                        ) : mode === "columns" ? (
                          <Columns2 className="h-3.5 w-3.5" />
                        ) : (
                          <LayoutGrid className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ))}
                  </div>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setSortOpen((v) => !v)}
                      aria-label={sortAsc ? t("panel.sortDesc") : t("panel.sortAsc")}
                      aria-expanded={sortOpen}
                      className="inline-flex h-6 items-center gap-1 rounded px-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <ArrowUpDown className="h-3 w-3" />
                      {sortKey === "time" ? t("panel.time") : sortKey === "size" ? t("panel.size") : t("panel.name")}
                    </button>
                    {sortOpen ? (
                      <div role="menu" className="absolute right-0 top-7 z-50 w-32 rounded-lg border border-border bg-popover p-1 text-xs shadow-lg">
                        {(["time", "size", "name"] as const).map((key) => (
                          <button
                            key={key}
                            type="button"
                            role="menuitemradio"
                            aria-checked={sortKey === key}
                            onClick={() => {
                              setSortKey(key);
                              setSortOpen(false);
                            }}
                            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-accent"
                          >
                            <span>{key === "time" ? t("panel.time") : key === "size" ? t("panel.size") : t("panel.name")}</span>
                            {sortKey === key ? <Check className="h-3 w-3" /> : null}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            setSortAsc((v) => !v);
                            setSortOpen(false);
                          }}
                          className="mt-0.5 flex w-full items-center gap-1 rounded border-t border-border px-2 py-1.5 text-left text-muted-foreground hover:bg-accent"
                        >
                          <ArrowUpDown className="h-3 w-3" />
                          {sortAsc ? t("panel.sortAsc") : t("panel.sortDesc")}
                        </button>
                      </div>
                    ) : null}
                  </div>
                  <DownloadAllMenu files={shown.filter((file) => !isCapturedResultFile(file))} />
                </>
              )}
              {panelKey === "compute" && (
                <>
                  <button
                    type="button"
                    aria-label={t("compute.help")}
                    aria-describedby={helpAnchor ? "compute-help" : undefined}
                    onMouseEnter={(e) => showHelp(e.currentTarget)}
                    onFocus={(e) => showHelp(e.currentTarget)}
                    onClick={(e) => showHelp(e.currentTarget)}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <Info className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-pressed={!muted}
                    aria-label={muted ? t("compute.muteOn") : t("compute.muteOff")}
                    title={muted ? t("compute.muteOn") : t("compute.muteOff")}
                    onClick={toggleMute}
                    data-state={muted ? "muted" : "on"}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    {muted ? <BellOff className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
                  </button>
                </>
              )}
              <button
                type="button"
                aria-label={t("panel.hide", { label })}
                onClick={onClose}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </>
          }
        />
        {!collapsed && (
          <>
            {isResults && (
              <ResultsFilter
                filter={filter}
                onFilter={setFilter}
                count={shown.length}
              />
            )}
            {isResults && resultsState.status === "error" && files.length > 0 ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/5 px-2 py-1 text-[11px] text-destructive"
              >
                <span>{t("panel.loadFailed", { label })}</span>
                <button
                  type="button"
                  data-panel-retry="true"
                  onClick={() => void refresh()}
                  className="rounded border border-destructive/30 px-1.5 py-0.5 font-medium"
                >
                  {t("panel.retry")}
                </button>
              </div>
            ) : null}
            {panelKey === "compute" ? (
              <ComputePanelBody jobs={jobs} state={computeState} onRetry={onRetryCompute} />
            ) : panelKey === "notes" ? (
              <NotesPanelBody key={conversationId} conversationId={conversationId} />
            ) : panelKey === "todo" ? (
              todoState.status === "loading" ? (
                <PanelStateView state="loading" title={t("panel.loading")} hint={t("panel.loadingHint")} />
              ) : todoState.status === "error" ? (
                <PanelStateView
                  state="error"
                  title={t("panel.loadFailed", { label })}
                  hint={t("panel.loadFailedHint")}
                  detail={todoState.error}
                  retryLabel={t("panel.retry")}
                  onRetry={onRetryTodo}
                />
              ) : todoItems.length > 0 ? (
                <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2" data-panel-todo-list="true">
                  <ul className="space-y-0.5 text-sm">
                    {todoItems.map((item, i) => (
                      <li key={item.id ?? "todo-" + i} className="flex items-start gap-2 rounded-md px-2 py-1.5">
                        <span
                          className={cn(
                            "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                            item.state === "done"
                              ? "border-primary bg-primary text-primary-foreground"
                              : item.state === "running"
                                ? "border-primary/60"
                                : "border-border",
                          )}
                          data-todo-state={item.state}
                        >
                          {item.state === "done" ? (
                            <Check className="h-3 w-3" strokeWidth={3} />
                          ) : item.state === "running" ? (
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
                          ) : null}
                        </span>
                        <span
                          className={cn(
                            "min-w-0 flex-1 break-words",
                            item.state === "done" ? "text-muted-foreground" : "text-foreground",
                          )}
                        >
                          {item.label}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <PanelStateView
                  state="empty"
                  title={t(empty.titleKey)}
                  hint={t(empty.hintKey)}
                  image={panelKey === "todo" ? "/todo-empty.png" : undefined}
                />
              )
            ) : resultsState.status === "loading" && files.length === 0 ? (
              <PanelStateView state="loading" title={t("panel.loading")} hint={t("panel.loadingHint")} />
            ) : resultsState.status === "error" && files.length === 0 ? (
              <PanelStateView
                state="error"
                title={t("panel.loadFailed", { label })}
                hint={t("panel.loadFailedHint")}
                detail={resultsState.error}
                retryLabel={t("panel.retry")}
                onRetry={onRetryResults}
              />
            ) : shown.length === 0 ? (
              <PanelStateView
                state="empty"
                title={files.length === 0 ? t(empty.titleKey) : t("panel.noMatchFiles")}
                hint={files.length === 0 ? t(empty.hintKey) : undefined}
                image={files.length === 0 ? "/lines.png" : undefined}
              />
            ) : view === "columns" ? (
              <ResultsColumns
                files={shown}
                userId={userId}
                onDelete={onDeleteFile}
                onPreview={onPreviewFile}
              />
            ) : view === "grid" ? (
              <ResultsGrid
                files={shown}
                userId={userId}
                onDelete={onDeleteFile}
                onPreview={onPreviewFile}
              />
            ) : (
              <ResultsList
                files={shown}
                userId={userId}
                onDelete={onDeleteFile}
                onPreview={onPreviewFile}
              />
            )}
          </>
        )}
      </div>
      {helpAnchor && <ComputeHelpPopover anchor={helpAnchor} onClose={() => setHelpAnchor(null)} />}
    </>
  );
}

/* ---------------------------------------------------------------- *
 * 澄清卡：动态问卷（问题/选项全部来自后端卡片，不写死科学澄清）
 * ---------------------------------------------------------------- */

function clarificationDraftOf(card: ClarificationCard, state?: ClarificationState): ClarificationAnswer[] {
  // 处理中展示服务端校验过的重试快照，但不作为已完成答案。
  if (state?.cardId === card.id && state.status === "processing" && state.retrySubmission?.submissionId === state.submissionId) {
    const validated = validateClarificationSubmission(card, state.retrySubmission);
    return validated.ok ? validated.submission.answers : [];
  }
  if (state?.cardId === card.id && state.status === "submitted") {
    return (state.answers ?? []).filter((answer) => card.questions.some((q) => q.id === answer.questionId));
  }
  return [];
}

function ClarificationQuestionControl({
  question,
  answer,
  disabled,
  onChange,
}: {
  question: ClarificationQuestion;
  answer?: ClarificationAnswer;
  disabled?: boolean;
  onChange: (answer: ClarificationAnswer) => void;
}) {
  const optionIds = answer?.optionIds ?? [];
  const text = answer?.text ?? "";

  const emit = (nextOptionIds: string[], nextText: string) => {
    const trimmed = nextText.trim();
    onChange({
      questionId: question.id,
      optionIds: nextOptionIds,
      ...(trimmed ? { text: trimmed } : {}),
    });
  };

  const toggleOption = (id: string) => {
    if (question.type === "single") {
      emit(optionIds.includes(id) ? [] : [id], text);
    } else {
      emit(
        optionIds.includes(id) ? optionIds.filter((v) => v !== id) : [...optionIds, id],
        text,
      );
    }
  };

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium leading-snug text-foreground">
        {question.title}
        {question.required && <span className="ml-0.5 text-muted-foreground">*</span>}
      </p>

      {question.type !== "text" && (
        <div className="flex flex-wrap gap-1.5">
          {question.options.map((option) => {
            const active = optionIds.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => toggleOption(option.id)}
                className={cn(
                  "rounded-full border px-3 py-1 text-sm transition-colors",
                  active
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border text-foreground hover:bg-accent",
                  disabled && "cursor-not-allowed opacity-60",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      )}

      {question.type === "text" && (
        <textarea
          value={text}
          disabled={disabled}
          rows={2}
          onChange={(e) => emit([], e.target.value)}
          placeholder="请输入…"
          className="w-full rounded-md border border-border bg-muted/50 px-3 py-2 text-sm leading-normal outline-none transition-colors placeholder:text-muted-foreground focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        />
      )}

      {question.allowCustomAnswer && question.type !== "text" && (
        <input
          value={text}
          disabled={disabled}
          onChange={(e) => emit(optionIds, e.target.value)}
          placeholder="或输入自定义回答…"
          className="w-full rounded-md border border-border bg-muted/50 px-3 py-1.5 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        />
      )}
    </div>
  );
}

type ClarificationCardViewProps = {
  card: ClarificationCard;
  state?: ClarificationState;
  disabled?: boolean;
  error?: string | null;
  /**
   * History-only surface (Biomni gate): render the saved card/answers but never
   * a control that could submit a new clarification.
   */
  readOnly?: boolean;
  onSubmit: (submission: ClarificationSubmission) => void;
};

export function ClarificationCardView(props: ClarificationCardViewProps) {
  // A message can be refreshed in place. Its next card must own a fresh draft
  // and submission identity even when the surrounding message row is reused.
  return <ClarificationCardForm key={props.card.id} {...props} />;
}

function ClarificationCardForm({
  card,
  state,
  disabled = false,
  error,
  readOnly = false,
  onSubmit,
}: ClarificationCardViewProps) {
  const matchingState = state?.cardId === card.id ? state : undefined;
  // Foreign metadata must neither display another card's answers nor reopen a
  // card whose authoritative lifecycle is unknown.
  const status = state && !matchingState ? "superseded" : clarificationUiStatus(matchingState);
  const retry = matchingState?.retrySubmission?.submissionId === matchingState?.submissionId
    ? validateClarificationSubmission(card, matchingState?.retrySubmission) : null;
  const [submissionId] = useState(() => newClarificationSubmissionId());
  const [draft, setDraft] = useState<ClarificationAnswer[]>(() => clarificationDraftOf(card, matchingState));

  const interactive = !readOnly && (status === "pending" || status === "none");
  const displayedAnswers = interactive ? draft : clarificationDraftOf(card, matchingState);
  const controlsDisabled = disabled || !interactive;
  const complete = clarificationAnswersComplete(card, draft);
  const canSubmit = interactive && complete && !disabled;

  const setAnswer = (next: ClarificationAnswer) => {
    setDraft((prev) => {
      const others = prev.filter((entry) => entry.questionId !== next.questionId);
      const hasValue = next.optionIds.length > 0 || Boolean(next.text?.trim());
      return hasValue ? [...others, next] : others;
    });
  };

  const submit = () => {
    if (!interactive || disabled) return;
    const submission = buildClarificationSubmission(card, draft, submissionId);
    if (submission) onSubmit(submission);
  };

  const summary = status === "submitted" ? clarificationAnswerSummary(card, matchingState?.answers ?? []) : [];

  return (
    <div
      className="mt-3 w-full rounded-lg border border-border bg-background p-3 text-left"
      data-clarification-status={status}
      data-clarification-card={card.id}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{card.title}</p>
          {card.description && (
            <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{card.description}</p>
          )}
        </div>
        {status === "submitted" && (
          <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
            <ShieldCheck className="h-3 w-3" />
            <T>{"已提交"}</T></span>
        )}
      </div>

      {status === "processing" && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground">
          <span className="h-1.5 w-1.5 flex-shrink-0 animate-pulse rounded-full bg-primary" />
          <T>{"回答已接收，正在处理…"}</T>{retry?.ok && (
            <button type="button" disabled={disabled} onClick={() => onSubmit(retry.submission)} className="rounded border border-border px-2 py-1 disabled:opacity-40"><T>{"重试处理"}</T></button>
          )}
        </div>
      )}
      {status === "superseded" && (
        <div className="mb-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground">
          <T>{"该澄清卡已过期或已被新主题替代，不可再提交。"}</T></div>
      )}

      {status === "submitted" && summary.length > 0 ? (
        <div className="space-y-1.5">
          {summary.map((row) => (
            <div key={row.questionId} className="text-sm">
              <span className="text-muted-foreground">{row.title}：</span>
              <span className="text-foreground">{row.value}</span>
            </div>
          ))}
        </div>
      ) : readOnly ? (
        // WP2-5: historical card shown as a read-only record; the Biomni gate
        // has no questionnaire, so there is no control to submit.
        <div className="rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground" data-clarification-readonly="true">
          <T>{"历史澄清卡为只读记录；当前 Biomni 执行模式不再接受新的澄清提交。"}</T>
        </div>
      ) : (
        <div className="space-y-3">
          {card.questions.map((question) => (
            <ClarificationQuestionControl
              key={question.id}
              question={question}
              answer={displayedAnswers.find((entry) => entry.questionId === question.id)}
              disabled={controlsDisabled}
              onChange={setAnswer}
            />
          ))}

          {interactive && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!canSubmit}
                onClick={submit}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5 stroke-[3]" />
                <T>{"提交"}</T></button>
              {!complete && (
                <span className="text-xs text-muted-foreground"><T>{"请先回答所有带 * 的必答题"}</T></span>
              )}
            </div>
          )}

          {error && (interactive || status === "processing") && (
            <p className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">{error}</p>
          )}
        </div>
      )}
    </div>
  );
}

export function ChatView({
  conversationId,
  taskTitle,
  topbarSkill,
  capturedSession,
  biomniGate = false,
}: {
  conversationId: string;
  taskTitle: string;
  topbarSkill?: string;
  /** Replay a captured Biomni session without touching the live APIs. */
  capturedSession?: CapturedBiomniSession;
  /**
   * WP2-5: the conversation runs under the Biomni gate, so new clarification
   * cards are read-only history and no submit path exists.
   */
  biomniGate?: boolean;
}) {
  // Conversation-local drafts, requests and errors must not survive a switch.
  return (
    <ChatSession
      key={conversationId}
      conversationId={conversationId}
      taskTitle={taskTitle}
      topbarSkill={topbarSkill}
      capturedSession={capturedSession}
      biomniGate={biomniGate}
    />
  );
}

function ChatSession({
  conversationId,
  taskTitle,
  topbarSkill,
  capturedSession,
  biomniGate = false,
}: {
  conversationId: string;
  taskTitle: string;
  topbarSkill?: string;
  capturedSession?: CapturedBiomniSession;
  biomniGate?: boolean;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const captured = capturedSession;
  const capturedFiles = useMemo(() => (captured?.results?.files ? capturedResultsToResultFiles(captured.results.files) : []), [captured]);
  const [messages, setMessages] = useState<ChatMessage[]>(() => (captured ? capturedMessagesToChat(captured.messages) : []));
  const [input, setInput] = useState("");
  const lastAssistantMessageId = [...messages].reverse().find((message) => message.role === "assistant")?.id;
  const [sending, setSending] = useState(false);
  /** Visible reasoning from the in-flight SSE turn, folded into the answer when done. */
  const [liveThinking, setLiveThinking] = useState<ThinkingStep[]>([]);
  /** Strict A1 events for the in-flight turn. */
  const [liveA1Events, setLiveA1Events] = useState<A1StreamEvent[]>([]);
  /** task-8: extra trace frames from the SSE (tool/plan/answer/citations/...). */
  const [liveTraceEvents, setLiveTraceEvents] = useState<unknown[]>([]);
  const streamRef = useRef<{ abort: () => void } | null>(null);
  const [autoMode, setAutoMode] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const [tipIndex, setTipIndex] = useState(0);
  const [fetchedTitle, setFetchedTitle] = useState("");
  const title = taskTitle || fetchedTitle;

  /**
   * Captured task sessions that launched an app render it in a collapsible right
   * panel (site-click-tour 011–013). The app is inferred from the conversation
   * content; no app mention means no panel.
   */
  const detectedApp = useMemo(
    () =>
      detectAppId(
        ...[...messages].reverse().map((message) =>
          `${message.content}\n${message.cards ? JSON.stringify(message.cards) : ""}`,
        ),
        title,
        taskTitle,
      ),
    [messages, title, taskTitle],
  );
  const [appPanelClosed, setAppPanelClosed] = useState(false);
  useEffect(() => {
    setAppPanelClosed(false);
  }, [detectedApp]);
  /** 右侧「结果」区的文件列表 —— 与侧栏云盘同源（/api/projects）；捕获会话用 fixture。 */
  const [projectFiles, setProjectFiles] = useState<ResultFile[]>(() => capturedFiles);
  /** 下载链接按 relPath 直接拼（relPath 首段就是 userId，不能再加一次） */
  const [userId, setUserId] = useState("");
  /** 右栏四区的载入状态：数据未回来前显示 capture 的 loading 态。 */
  const [messagesLoad, setMessagesLoad] = useState<PanelLoadState>(() =>
    captured || !conversationId ? { status: "ready", error: null } : { status: "loading", error: null },
  );
  const [filesLoad, setFilesLoad] = useState<PanelLoadState>(() =>
    captured ? { status: "ready", error: null } : { status: "loading", error: null },
  );
  const [computeJobs, setComputeJobs] = useState<ComputeJob[]>([]);
  const [computeLoad, setComputeLoad] = useState<PanelLoadState>(() =>
    captured ? { status: "ready", error: null } : { status: "loading", error: null },
  );
  const filesSeq = useRef(0);
  const computeSeq = useRef(0);

  // 模型档位 + 布局面板显隐（对应顶栏「布局」与输入卡「标准」）
  const [modelTier, setModelTier] = useState<ModelTier>("standard");
  const [modelAnchor, setModelAnchor] = useState<AnchorBox | null>(null);
  const [layoutAnchor, setLayoutAnchor] = useState<AnchorBox | null>(null);
  // 默认四个分区全开（与 Biomni 的右侧面板默认一致）：用户不需要先去找「布局」才能看到计算与笔记。
  const [panels, setPanels] = useState<Record<LayoutPanelKey, boolean>>({
    todo: true,
    results: true,
    compute: true,
    notes: true,
  });
  const openPanels = LAYOUT_PANELS.filter((p) => panels[p.key]);
  /**
   * 执行器分栏默认关闭（Biomni Lab 单列布局）。只有点开某条回答的计划/轨迹卡
   * 才会为那一轮打开右栏；再点一次或点关闭按钮回到单列。
   */
  const [executorTurnId, setExecutorTurnId] = useState<string | null>(null);
  const executorMessage = useMemo(
    () => (executorTurnId ? messages.find((m) => m.id === executorTurnId) ?? null : null),
    [messages, executorTurnId],
  );
  const toggleExecutor = useCallback((messageId: string) => {
    setExecutorTurnId((current) => (current === messageId ? null : messageId));
  }, []);
  const forkFrom = useCallback(
    async (messageId: string) => {
      if (!conversationId) return;
      const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/fork`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ messageId }),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string };
      if (res.ok && body.id) router.push(`/workbench/t/${encodeURIComponent(body.id)}`);
    },
    [conversationId, router],
  );
  /** 结果区点文件 → 中间列的文件预览面板 */
  const [previewFile, setPreviewFile] = useState<ResultFile | null>(null);
  const [reviewMessageId, setReviewMessageId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // 澄清提交：进行中/错误 + 会话隔离守卫。
  const [clarificationSubmitting, setClarificationSubmitting] = useState(false);
  const [clarificationError, setClarificationError] = useState<string | null>(null);
  const conversationRef = useRef(conversationId);
  const clarificationSeq = useRef(0);
  const messageLoadSeq = useRef(0);

  // 顶栏标题：优先用调用方给的，否则从任务列表里按 conversationId 找
  useEffect(() => {
    if (captured || taskTitle) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/conversations", { headers: authHeaders() });
        if (!res.ok) return;
        const data = await res.json();
        const hit = (data.tasks || []).find(
          (t: { conversationId: string; title: string }) => t.conversationId === conversationId,
        );
        if (alive && hit?.title) setFetchedTitle(hit.title);
      } catch {
        /* 标题取不到就留空 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [captured, conversationId, taskTitle]);

  const loadMessages = useCallback((id: string) => {
    if (captured) return Promise.resolve();
    if (!id || conversationRef.current !== id) return Promise.resolve();
    const seq = ++messageLoadSeq.current;
    setMessagesLoad({ status: "loading", error: null });
    let request: Promise<Response>;
    try {
      request = fetch(`/api/chat?conversationId=${encodeURIComponent(id)}`, {
        headers: authHeaders(),
      });
    } catch {
      setMessagesLoad({ status: "error", error: "fetch" });
      return Promise.resolve();
    }
    return request
      .then(async (res) => {
        if (!res.ok) {
          if (conversationRef.current === id && seq === messageLoadSeq.current) {
            setMessagesLoad({ status: "error", error: `HTTP ${res.status}` });
          }
          return;
        }
        const data = await res.json().catch(() => null);
        if (!data) {
          if (conversationRef.current === id && seq === messageLoadSeq.current) {
            setMessagesLoad({ status: "error", error: "empty" });
          }
          return;
        }
        // 只接收当前代际的最新读取；同会话乱序和 A→B→A 都不能回填旧快照。
        if (conversationRef.current !== id || seq !== messageLoadSeq.current) return;
        setMessages(
          (data.messages || []).map((m: { id: string; role: string; content: string; cards?: unknown; clarificationState?: ClarificationState; thinking?: unknown; a1Events?: unknown; traceEvents?: unknown; artifacts?: unknown }) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            cards: Array.isArray(m.cards) ? m.cards : undefined,
            artifacts: Array.isArray(m.artifacts) ? (m.artifacts as MessageArtifact[]) : undefined,
            clarificationState: m.clarificationState,
            thinking: Array.isArray(m.thinking) ? (m.thinking as ThinkingStep[]) : undefined,
            a1Events: normalizeA1Events(m.a1Events),
            // task-8: unified trace (always an array for new rows; old rows omit it)
            traceEvents: Array.isArray(m.traceEvents) ? m.traceEvents : undefined,
          })),
        );
        setMessagesLoad({ status: "ready", error: null });
      })
      .catch(() => {
        if (conversationRef.current === id && seq === messageLoadSeq.current) {
          setMessagesLoad({ status: "error", error: "network" });
        }
      });
  }, []);

  useEffect(() => {
    conversationRef.current = conversationId;
    // 使任何在途澄清提交失效：旧会话的结果/错误都不允许回填到新会话。
    clarificationSeq.current += 1;
    const timer = captured ? null : window.setTimeout(() => void loadMessages(conversationId), 0);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      streamRef.current?.abort();
      streamRef.current = null;
      conversationRef.current = "";
      messageLoadSeq.current += 1;
      clarificationSeq.current += 1;
    };
  }, [captured, conversationId, loadMessages]);

  const loadFiles = useCallback(() => {
    if (captured) return Promise.resolve();
    const seq = ++filesSeq.current;
    setFilesLoad({ status: "loading", error: null });
    let request: Promise<Response>;
    try {
      // 结果栏只属于当前任务：按会话过滤，历史 job/airway 文件不再混进来。
      const scoped = conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : "";
      request = fetch(`/api/projects${scoped}`, { headers: authHeaders() });
    } catch {
      setFilesLoad({ status: "error", error: "fetch" });
      return Promise.resolve();
    }
    return request
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data) throw new Error("empty");
        return data;
      })
      .then((data) => {
        if (seq !== filesSeq.current) return;
        if (data?.project?.userId) setUserId(String(data.project.userId));
        const projectUserId = String(data?.project?.userId || "");
        setProjectFiles(
          (data.files || []).map(
            (f: { id?: string; name: string; relPath?: string; createdAt?: string; size?: number }) => {
              const sourcePath = f.relPath || f.name;
              return {
                id: f.id ?? "",
                name: f.name,
                relPath: displayProjectPath(sourcePath, conversationId),
                href: projectFileHref(projectUserId, sourcePath),
                time: relativeTime(f.createdAt),
                size: typeof f.size === "number" ? f.size : 0,
              };
            },
          ),
        );
        setFilesLoad({ status: "ready", error: null });
      })
      .catch((e) => {
        if (seq !== filesSeq.current) return;
        setFilesLoad({
          status: "error",
          error: e instanceof Error && e.message ? e.message : "network",
        });
      });
  }, [captured, conversationId]);

  /** 计算区只读本用户的作业列表；失败时保留旧列表并给出重试。 */
  const loadCompute = useCallback(() => {
    if (captured) return Promise.resolve();
    const seq = ++computeSeq.current;
    setComputeLoad({ status: "loading", error: null });
    let request: Promise<Response>;
    try { request = fetch("/api/jobs", { headers: authHeaders() }); } catch {
      setComputeLoad({ status: "error", error: "fetch" });
      return Promise.resolve();
    }
    return request
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (seq !== computeSeq.current) return;
        setComputeJobs(computeJobsFromPayload(data));
        setComputeLoad({ status: "ready", error: null });
      })
      .catch((e) => {
        if (seq !== computeSeq.current) return;
        setComputeLoad({
          status: "error",
          error: e instanceof Error && e.message ? e.message : "network",
        });
      });
  }, [captured]);

  /** 结果区删除单个文件：走 DELETE /api/files/{id}，随后刷新列表。 */
  const deleteFile = useCallback(
    async (f: ResultFile) => {
      if (captured || !f.id) return;
      try {
        const res = await fetch(`/api/files/${encodeURIComponent(f.id)}`, {
          method: "DELETE",
          headers: authHeaders(),
        });
        if (res.ok) await loadFiles();
      } catch {
        /* 删除失败保持原样，列表不清空 */
      }
    },
    [captured, loadFiles],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void loadFiles(), 0);
    return () => window.clearTimeout(timer);
  }, [loadFiles, conversationId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadCompute(), 0);
    return () => window.clearTimeout(timer);
  }, [loadCompute, conversationId]);

  useEffect(() => {
    const timer = window.setInterval(() => setTipIndex((i) => (i + 1) % TIPS.length), 9000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!sending) return;
    const timer = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [sending]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  const send = useCallback(() => {
    const query = input.trim();
    if (!query || sending) return;
    const target = conversationId;
    setInput("");
    setSending(true);
    setElapsed(0);
    setLiveThinking([]);
    setLiveA1Events([]);
    setLiveTraceEvents([]);
    setMessages((prev) => [...prev, { id: `local-${Date.now()}`, role: "user", content: query }]);

    let settled = false;
    const finish = (error?: string) => {
      if (settled) return;
      settled = true;
      streamRef.current = null;
      if (conversationRef.current !== target) return;
      if (error) {
        setMessages((prev) => [
          ...prev,
          { id: `local-e-${Date.now()}`, role: "assistant", content: error },
        ]);
        setSending(false);
        setLiveThinking([]);
    setLiveA1Events([]);
    setLiveTraceEvents([]);
        return;
      }
      // The reply/cards/thinking are already durable; reload the authoritative
      // transcript so a refresh and the live view agree.
      void Promise.all([loadMessages(target), loadFiles(), loadCompute()]).finally(() => {
        if (conversationRef.current !== target) return;
        setSending(false);
        setLiveThinking([]);
    setLiveA1Events([]);
    setLiveTraceEvents([]);
      });
    };

    streamRef.current = streamZhisheng(
      { query, conversationId: target },
      {
        onThinking: (step: ThinkingStep) => {
          if (conversationRef.current !== target) return;
          setLiveThinking((prev) => [...prev, step]);
        },
        onA1Event: (event: A1StreamEvent) => {
          if (conversationRef.current !== target) return;
          setLiveA1Events((prev) => [...prev, event]);
        },
        // task-8 SSE adds `event: trace` frames (tool/plan/answer/citations/...).
        onTraceEvent: (event: unknown) => {
          if (conversationRef.current !== target) return;
          setLiveTraceEvents((prev) => [...prev, event]);
        },
        onDone: () => finish(),
        onError: (e: { message: string }) => finish(e.message || t("chat.error")),
        onAbort: () => finish(),
      } as unknown as Parameters<typeof streamZhisheng>[1],
    );
  }, [conversationId, input, loadCompute, loadFiles, loadMessages, sending, t]);

  /**
   * 提交澄清回答（真实 JSON 入口 POST /api/chat，`clarification` 专用路径）。
   * - 未收到 200 前绝不把卡标成已提交；成功后重载消息，让服务端派生的
   *   `clarificationState` 作为唯一权威状态。
   * - 序号守卫：切会话或更新的提交会失效旧的 in-flight 请求，旧响应不回填。
   * - 失败保留同一 submissionId，重试走服务端幂等（replay/conflict 语义）。
   */
  const submitClarification = useCallback(
    async (submission: ClarificationSubmission) => {
      // WP2-5 defence in depth: the server refuses this under the Biomni gate
      // and the UI renders no controls, but an in-flight/old client must not
      // even send the request.
      if (biomniGate) {
        setClarificationError(CLARIFICATION_DISABLED_MESSAGE);
        return;
      }
      const id = conversationRef.current;
      const seq = clarificationSeq.current + 1;
      clarificationSeq.current = seq;
      setClarificationSubmitting(true);
      setClarificationError(null);
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ conversationId: id, clarification: submission }),
        });
        let body: unknown = null;
        try {
          body = await res.json();
        } catch {
          /* 非 JSON 响应按失败处理 */
        }
        if (seq !== clarificationSeq.current) return; // 已切会话/已有更新提交
        if (res.ok) {
          await loadMessages(id);
        } else {
          setClarificationError(clarificationErrorMessage(body));
          // conflict/superseded/not_found 都要回到权威状态，让卡如实反映。
          await loadMessages(id);
        }
      } catch {
        if (seq !== clarificationSeq.current) return;
        setClarificationError("提交失败，请稍后重试。");
      } finally {
        if (seq === clarificationSeq.current) setClarificationSubmitting(false);
      }
    },
    [biomniGate, loadMessages],
  );

  const runtimeLabel = useMemo(() => {
    if (!sending) return "0s";
    const m = Math.floor(elapsed / 60);
    const s = elapsed % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  }, [elapsed, sending]);
  /** Captured sessions carry their own chip + runtime readout (6m 44s). */
  const displaySkill = captured?.skill ?? topbarSkill;
  const displayRuntime = captured?.runtimeLabel ?? runtimeLabel;
  const todoItems = useMemo(() => capturedTodoItems(captured, messages), [captured, messages]);

  return (
    <>
      <ChatTopbar
        projectName={t("sidebar.quickTask")}
        taskTitle={title || t("chat.task")}
        skill={displaySkill}
        runtimeLabel={displayRuntime}
        onShare={() => setShareOpen(true)}
        onLayout={setLayoutAnchor}
      />

      <div className="relative flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col">
          {/* 默认单列（Biomni Lab）；只有点开某轮的计划/轨迹卡才切到两列 + 执行器。 */}
          <div
            className={cn(
              "flex min-h-0 flex-1 flex-col",
              executorMessage && "lg:grid lg:auto-rows-[minmax(0,1fr)] lg:grid-cols-2 lg:overflow-hidden",
            )}
          >
            <div className="flex min-h-0 flex-1 flex-col">
            <div
              ref={scrollRef}
              className="min-h-0 flex-1 overflow-y-auto [&::-webkit-scrollbar]:w-4 [&::-webkit-scrollbar-track]:bg-transparent"
            >
            <div className="mx-auto w-full max-w-[740px] lg:-translate-x-[10px] space-y-4 px-4 p-4 pt-6 lg:px-6">
              {messages.length === 0 && !sending ? (
                <div className="flex flex-col items-center justify-center py-24 text-center text-muted-foreground">
                  <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/20">
                    <Search className="h-7 w-7 text-foreground/60" />
                  </div>
                  <p className="text-lg font-medium text-foreground">{t("chat.emptyTitle")}</p>
                  <p className="mt-1 text-sm">{t("chat.emptyHint")}</p>
                </div>
              ) : (
                messages.map((m) => (
                  <MessageRow
                    key={m.id}
                    message={m}
                    clarificationSubmitting={clarificationSubmitting}
                    clarificationError={clarificationError}
                    clarificationReadOnly={biomniGate}
                    onClarificationSubmit={(submission) => void submitClarification(submission)}
                    executorOpen={executorTurnId === m.id}
                    onToggleExecutor={toggleExecutor}
                    onFork={forkFrom}
                    onReview={setReviewMessageId}
                    isLastAssistant={m.id === lastAssistantMessageId}
                    onFollowUp={(question) => setInput(question)}
                  />
                ))
              )}

              {sending && (
                <div className="w-full">
                  <div className="flex items-start justify-start">
                    <div className="w-full rounded-lg p-3">
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
                        {t("chat.working")}
                      </div>
                      <TraceTimeline
                        events={normalizeTraceMessage({
                          id: "live",
                          role: "assistant",
                          content: "",
                          a1Events: liveA1Events as unknown as A1StreamEvent[],
                          traceEvents: liveTraceEvents.length ? liveTraceEvents : undefined,
                          thinking: liveThinking,
                        })}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
            </div>

            <div className="mx-auto w-full max-w-[740px] lg:-translate-x-[10px]">
            <Composer
              value={input}
              onChange={setInput}
              onSend={() => void send()}
              onStop={() => streamRef.current?.abort()}
              sending={sending}
              disabled={!sending && !input.trim()}
              autoMode={autoMode}
              onAutoModeChange={setAutoMode}
              model={modelTier === "max" ? t("composer.modelMax") : t("composer.modelStandard")}
              onModelChange={setModelAnchor}
              tip={t(TIPS[tipIndex])}
              onFilesChanged={loadFiles}
            />
            </div>
            </div>

            {/* BioAgent 执行器：只在用户点开某轮计划/轨迹卡时出现。桌面等宽并排，
                窄屏堆叠在对话下方，可用面板右上角的关闭按钮收起。 */}
            {executorMessage ? (
              <div className="max-h-[45%] min-h-[180px] shrink-0 overflow-y-auto border-t border-border lg:max-h-none lg:min-h-0 lg:border-l lg:border-t-0">
                <BiomniExecutorPanel
                  liveEvents={liveA1Events}
                  persisted={executorMessage}
                  sending={sending}
                  onClose={() => setExecutorTurnId(null)}
                />
              </div>
            ) : null}
          </div>

          {/* 文件预览：覆盖中间列，左右两侧面板保持可见 */}
          {previewFile && (
            <FilePreview
              file={previewFile}
              userId={userId}
              onClose={() => setPreviewFile(null)}
            />
          )}

          {reviewMessageId && conversationId ? (
            <ScienceReviewDialog
              conversationId={conversationId}
              messageId={reviewMessageId}
              onClose={() => setReviewMessageId(null)}
            />
          ) : null}
        </div>

        {detectedApp && !appPanelClosed ? (
          <div className="hidden min-w-0 shrink-0 lg:flex" style={{ width: "58.4%" }}>
            <AppFrame
              appId={detectedApp}
              tabTitle={APP_META[detectedApp].tabTitle}
              initialBreadcrumb="index"
              onClose={() => setAppPanelClosed(true)}
            />
          </div>
        ) : null}

        {(!detectedApp || appPanelClosed) && openPanels.length > 0 && (
          <div className="hidden w-[488px] min-w-[250px] shrink-0 flex-col overflow-y-auto border-l border-border bg-background lg:flex">
            {openPanels.map((p, i) => (
              <DockPanel
                key={p.key}
                index={i}
                panelKey={p.key}
                files={projectFiles}
                userId={userId}
                empty={PANEL_EMPTY[p.key]}
                conversationId={conversationId}
                todoState={messagesLoad}
                todoItems={todoItems}
                defaultCollapsed={captured ? (captured.collapsed ?? ["compute", "notes"]).includes(p.key) : false}
                equalSplit={Boolean(captured) && (p.key === "todo" || p.key === "results")}
                resultsState={filesLoad}
                computeState={computeLoad}
                jobs={computeJobs}
                onRetryTodo={() => void loadMessages(conversationId)}
                onRetryResults={() => void loadFiles()}
                onRetryCompute={() => void loadCompute()}
                onDeleteFile={(f) => void deleteFile(f)}
                onPreviewFile={setPreviewFile}
                onRefresh={loadFiles}
                onClose={() => setPanels((v) => ({ ...v, [p.key]: false }))}
              />
            ))}
          </div>
        )}
      </div>

      <ShareDialog open={shareOpen} onClose={() => setShareOpen(false)} title={title || t("chat.task")} conversationId={conversationId} />

      {layoutAnchor && (
        <LayoutMenu
          anchor={layoutAnchor}
          visible={panels}
          onToggle={(k) => setPanels((v) => ({ ...v, [k]: !v[k] }))}
          onClose={() => setLayoutAnchor(null)}
        />
      )}

      {modelAnchor && (
        <ModelPicker
          anchor={modelAnchor}
          value={modelTier}
          onChange={setModelTier}
          onClose={() => setModelAnchor(null)}
          onOpenSettings={() => router.push("/workbench/settings")}
        />
      )}
    </>
  );
}


/* ---------------------------------------------------------------- *
 * 单条消息 —— 严格对齐存档两种气泡
 * ---------------------------------------------------------------- */

function FollowUpQuestions({
  answer,
  questions: fixtureQuestions,
  onPick,
}: {
  answer: string;
  /** Captured session supplies the exact questions; live turns fetch them. */
  questions?: string[];
  onPick?: (question: string) => void;
}) {
  const fixtureKey = fixtureQuestions?.join("\u0000") ?? "";
  const [questions, setQuestions] = useState<string[]>(() => (fixtureQuestions?.length ? fixtureQuestions : []));
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (fixtureKey) {
      setQuestions(fixtureKey.split("\u0000"));
      return;
    }
    let alive = true;
    const controller = new AbortController();
    void fetch("/api/followups", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ answer }),
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : { questions: [] }))
      .then((data: { questions?: string[] }) => { if (alive && Array.isArray(data.questions)) setQuestions(data.questions); })
      .catch(() => undefined);
    return () => { alive = false; controller.abort(); };
  }, [answer, fixtureKey]);
  if (!questions.length) return null;
  return (
    <div className="mt-4 border-t border-border/50 pt-4">
      <button type="button" onClick={() => setOpen((value) => !value)} className="flex w-full items-center justify-between gap-3 rounded-md px-1 py-1 text-left text-muted-foreground transition-colors hover:text-foreground">
        <span className="flex items-center gap-2 text-sm font-medium"><Lightbulb className="h-4 w-4" /><T>{"后续问题"}</T></span>
        <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
      </button>
      {open ? <div className="mt-2 max-h-64 space-y-1 overflow-y-auto pr-2">{questions.map((question) => (
        <button key={question} type="button" onClick={() => onPick?.(question)} className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
          <CornerDownLeft className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-words">{question}</span>
        </button>
      ))}</div> : null}
    </div>
  );
}

function MessageRow({
  message,
  clarificationSubmitting = false,
  clarificationError = null,
  clarificationReadOnly = false,
  onClarificationSubmit,
  executorOpen = false,
  onToggleExecutor,
  onFork,
  onReview,
  isLastAssistant = false,
  onFollowUp,
}: {
  message: ChatMessage;
  clarificationSubmitting?: boolean;
  clarificationError?: string | null;
  /** WP2-5: Biomni gate — saved clarifications are history, not an entry. */
  clarificationReadOnly?: boolean;
  onClarificationSubmit?: (submission: ClarificationSubmission) => void;
  /** The executor split is open for this turn (only one turn at a time). */
  executorOpen?: boolean;
  onToggleExecutor?: (messageId: string) => void;
  onFork?: (messageId: string) => void;
  onReview?: (messageId: string) => void;
  isLastAssistant?: boolean;
  onFollowUp?: (question: string) => void;
}) {
  const { t } = useI18n();
  const isUser = message.role === "user";
  const clarificationCard = useMemo(() => clarificationCardFromCards(message.cards), [message.cards]);
  // 处理中可显示失败，并允许同一已保存回答重试；已提交/过期卡不显示错误。
  const showClarificationError =
    clarificationCard && ["pending", "processing"].includes(clarificationUiStatus(message.clarificationState))
      ? clarificationError
      : null;
  const [capturedTracesOpen, setCapturedTracesOpen] = useState(false);
  const planCard = isUser ? null : capturedCardOf(message, "plan-approval");
  const tracesCard = capturedCardOf(message, "traces");
  const sourcesCard = isUser ? null : capturedCardOf(message, "sources");
  const followUpCard = isUser ? null : capturedCardOf(message, "followups");
  const capabilityCard = isUser ? null : capturedCardOf(message, "capability-footer");
  const traceEvents = useMemo(() => normalizeTraceMessage(message), [message]);
  const traceSeconds = tracesCard && typeof tracesCard.seconds === "number" ? tracesCard.seconds : undefined;
  const sourcesFromTrace = traceEvents.reduce((max, event) => (event.kind === "sources" ? Math.max(max, event.count) : max), 0);
  const sourceCount = sourcesCard?.count ?? sourcesFromTrace;
  const hasTrace = traceEvents.length > 0 || Boolean(tracesCard);
  const traceBlock = hasTrace ? (
    <div className="mt-2" data-trace-toggle="true">
      <button
        type="button"
        onClick={() => setCapturedTracesOpen((value) => !value)}
        aria-expanded={capturedTracesOpen}
        className="inline-flex items-center gap-1.5 rounded border border-border/70 bg-card px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted/40"
      >
        <Code2 className="h-3 w-3" aria-hidden="true" />
        {traceSeconds !== undefined ? "Thought for " + traceSeconds + "s" : "Thought"}
        <span className="mx-1 h-3 w-px bg-border/60" aria-hidden="true" />
        {capturedTracesOpen ? "Hide traces" : "Show traces"}
        <ChevronRight className={cn("h-3 w-3 transition-transform", capturedTracesOpen && "rotate-90")} aria-hidden="true" />
      </button>
      {capturedTracesOpen ? (
        traceEvents.length ? (
          <>
            <TraceTimeline events={traceEvents} />
            {message.a1Events?.length && onToggleExecutor ? (
              <button
                type="button"
                onClick={() => onToggleExecutor(message.id)}
                className="mt-2 inline-flex items-center gap-1 rounded border border-border/70 bg-card px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted/40"
              >
                <Code2 className="h-3 w-3" aria-hidden="true" />
                {executorOpen ? "折叠执行器" : "在右侧打开执行器"}
              </button>
            ) : null}
          </>
        ) : (
          <p className="mt-2 text-[11px] text-muted-foreground/70">This turn has no persisted trace steps.</p>
        )
      ) : null}
    </div>
  ) : null;

  if (isUser) {
    return (
      <div className="group w-full">
        <div className="flex items-start justify-end">
          <div className="max-w-[70%] rounded-lg bg-sidebar p-3 text-foreground">
            <div className="min-w-0 break-words text-foreground [word-break:break-word]">
              <div className="max-w-full break-words">
                <p className="mb-3 whitespace-pre-wrap leading-relaxed last:mb-0 [overflow-wrap:anywhere]">
                  {message.content}
                </p>
              </div>
            </div>
            {message.attachments?.length ? (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" data-user-attachments="true">
                {message.attachments.map((attachment) => (
                  <span key={attachment.name} className="inline-flex min-w-0 items-center gap-1">
                    <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{attachment.name}</span>
                  </span>
                ))}
              </div>
            ) : null}
            {traceBlock}
          </div>
        </div>
        <div className="mt-1 flex items-center justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            aria-label={t("message.retry")}
            className="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button type="button" aria-label={t("message.copy")} className="rounded p-1 transition-colors hover:bg-muted/50">
            <Copy className="h-3 w-3 text-muted-foreground" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="flex items-start justify-start">
        <div className="w-full rounded-lg p-3">
          <div className="min-w-0 break-words text-foreground [word-break:break-word]">
            <div className="max-w-full break-words [overflow-wrap:anywhere]">
              <ReactMarkdown components={mdComponents} remarkPlugins={[remarkGfm]}>
                {message.content}
              </ReactMarkdown>
            </div>
          </div>

          {planCard ? (
            <PlanApprovalCard
              title={planCard.title}
              status={planCard.status}
              statusLabel={planCard.statusLabel}
              approvedReply={planCard.approvedReply}
            >
              {planCard.bodyMarkdown ? (
                <ReactMarkdown components={mdComponents} remarkPlugins={[remarkGfm]}>
                  {planCard.bodyMarkdown}
                </ReactMarkdown>
              ) : null}
            </PlanApprovalCard>
          ) : null}

          {message.artifacts?.length ? <MessageArtifacts artifacts={message.artifacts} /> : null}

          {traceBlock}

          {clarificationCard && (!clarificationReadOnly || Boolean(message.clarificationState)) && (
            <ClarificationCardView
              card={clarificationCard}
              state={message.clarificationState}
              disabled={clarificationSubmitting}
              readOnly={clarificationReadOnly}
              error={showClarificationError}
              onSubmit={(submission) => onClarificationSubmit?.(submission)}
            />
          )}

          {isLastAssistant ? (
          <div className="mt-2 flex flex-wrap items-center justify-end gap-1">
            {sourceCount > 0 ? (
              <div className="mr-auto">
                <SourceBadge count={sourceCount} label={sourcesCard?.label} />
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-end gap-1">
              <button
                type="button"
                onClick={() => onReview?.(message.id)}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                {t("message.review")}
              </button>
              <div className="mx-1.5 h-4 w-px bg-border/50" />
              <button
                type="button"
                aria-label={t("message.like")}
                className="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:bg-accent"
              >
                <ThumbsUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label={t("message.dislike")}
                className="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:bg-accent"
              >
                <ThumbsDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label={t("message.copy")}
                title={t("message.copy")}
                onClick={() => {
                  const copied = navigator.clipboard?.writeText(message.content);
                  if (copied) void copied.catch(() => undefined);
                }}
                className="rounded p-1 transition-colors hover:bg-muted/50"
              >
                <Copy className="h-3 w-3 text-muted-foreground" />
              </button>
              <div className="mx-1.5 h-4 w-px bg-border/50" />
              <button
                type="button"
                onClick={() => onFork?.(message.id)}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <GitFork className="h-3.5 w-3.5 shrink-0" />
                {t("message.newTaskFromHere")}
              </button>
            </div>
          </div>
          ) : null}
          {followUpCard?.questions?.length ? (
            <FollowUpQuestions answer={message.content} questions={followUpCard.questions} onPick={onFollowUp} />
          ) : isLastAssistant && !isUser ? (
            <FollowUpQuestions answer={message.content} onPick={onFollowUp} />
          ) : null}
          {capabilityCard?.text ? <CapabilityNote text={capabilityCard.text} /> : null}

        </div>
      </div>
    </div>
  );
}
