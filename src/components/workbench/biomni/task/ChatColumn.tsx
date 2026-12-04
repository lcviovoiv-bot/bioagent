"use client";

import { Children, cloneElement, isValidElement, useEffect, useMemo, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { useRouter } from "next/navigation";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ChevronDown,
  Code2,
  CornerDownRight,
  Copy,
  Lightbulb,
  Paperclip,
  RotateCw,
  Send,
  Microscope,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { apiFilesHref } from "@/lib/workbench/run-results";
import { cn } from "@/lib/utils";
import type { A1StreamEvent, ThinkingStep } from "@/lib/agent/stream-client";
import { normalizeA1Events } from "@/lib/agent/biomni/a1-event-groups";
import { sessionDockTodoItems } from "@/lib/agent/biomni/todo-write-items";
import type { SessionDetailSource } from "@/lib/agent/biomni/trace-source";
import { aiDisclosureLabel, shouldShowAiDisclosure } from "@/lib/agent/ai-disclosure";
import { useAiDisclosureEnabled } from "@/components/runtime/ai-disclosure-provider";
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
  CLARIFICATION_DISABLED_CODE,
  CLARIFICATION_DISABLED_MESSAGE,
} from "@/lib/agent/a1/clarification-mode";
import { relativeTime } from "@/components/workbench/biomni/BiomniShell";
import {
  CapabilityNote,
  ChatTraceSteps,
  PlanApprovalCard,
  SourceBadge,
  type LayoutPanelKey,
} from "@/components/workbench/biomni/overlays";
import { useI18n, T } from "@/lib/i18n";
import { withSwarmFence } from "@/components/swarm/swarm-fence";
import { normalizeTraceMessage } from "./TaskTrace";

/** 结果区里的一个文件（取自 /api/projects 的 files[]）。 */
export type ResultFile = import("@/lib/workbench/run-results").ResultFile;

/* ---------------------------------------------------------------- *
 * Markdown 映射 —— 逐个元素对齐存档里的 class
 * （存档用 tailwind typography 的 prose，本工程未装该插件，
 *   所以按同名字号/间距显式还原）
 * ---------------------------------------------------------------- */

const BASE_MD_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="mb-4 mt-6 break-words text-2xl font-bold first:mt-0">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-3 mt-5 break-words text-xl font-normal [&_strong]:font-normal">{children}</h2>
  ),
  h3: ({ children }) => <h3 className="mb-2 mt-4 break-words text-base font-semibold">{children}</h3>,
  p: ({ children }) => (
    <p className="mb-3 last:mb-0 leading-relaxed break-words overflow-wrap-anywhere">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="list-disc list-outside ml-5 mb-3 last:mb-0 space-y-1">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal list-outside ml-5 mb-3 last:mb-0 space-y-1">{children}</ol>
  ),
  li: ({ children }) => (
    <li className="leading-normal break-words overflow-wrap-anywhere">{children}</li>
  ),
  strong: ({ children }) => <strong className="font-semibold break-words">{children}</strong>,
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

export const mdComponents: Components = BASE_MD_COMPONENTS;

/* ------------------------------------------------------------------ *
 * W2 — file names inside the answer body are clickable
 *
 * The body mentions `airway_ma_plot.png` and the user expects to click it.
 * The safe rule is lookup-only: a token becomes a link **only** when it exactly
 * matches a name in this turn's result map (`Map<name, href>`). A method name, a
 * gene symbol or a bare number that happens to look like a file stays plain
 * text, so the body can never invent a download that does not exist.
 *
 * Only prose containers (p/li/td/th) are walked, and `<code>`/`<pre>`/`<a>` are
 * never descended into — code samples keep their literal text.
 * ------------------------------------------------------------------ */

/** Anything with a display name and a resolvable URL (MessageArtifact / ResultFile). */
export type FileLinkSource = {
  name: string;
  href?: string | null;
  relPath?: string | null;
};

/** `name → href`, skipping nameless rows and rows with no address. */
export function buildFileLinkMap(
  files: readonly FileLinkSource[] | null | undefined,
  userId = "",
): Map<string, string> {
  const map = new Map<string, string>();
  for (const file of files ?? []) {
    const name = typeof file?.name === "string" ? file.name.trim() : "";
    if (!name || map.has(name)) continue;
    const href =
      (typeof file.href === "string" && file.href.trim()) ||
      (file.relPath ? apiFilesHref(userId, file.relPath) : undefined) ||
      "";
    if (href) map.set(name, href);
  }
  return map;
}

/** A file name must stand alone: `plot.png` inside `my_plot.png.bak` is not a hit. */
const NAME_EDGE = "A-Za-z0-9_.-";

function linkifyText(text: string, links: Map<string, string>, keyPrefix: string): ReactNode[] {
  if (!text || links.size === 0) return [text];
  const names = [...links.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(
    `(?<![${NAME_EDGE}])(${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![${NAME_EDGE}])`,
    "g",
  );
  const out: ReactNode[] = [];
  let cursor = 0;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor) out.push(text.slice(cursor, start));
    const name = match[0];
    out.push(
      <a
        key={`${keyPrefix}-${index++}`}
        href={links.get(name)}
        // `download` keeps the browser from renaming the bytes after the last `/`.
        download={name}
        className="text-[var(--link)] underline underline-offset-2 hover:text-[var(--link-hover)]"
        data-file-link={name}
      >
        {name}
      </a>,
    );
    cursor = start + name.length;
  }
  if (cursor < text.length) out.push(text.slice(cursor));
  return out;
}

/**
 * Elements whose children are literal text, never a file name.
 *
 * Both forms have to be listed: the raw tag names cover elements react-markdown
 * has not replaced yet, and the component references cover what it hands us —
 * by then `type` is the function component from `BASE_MD_COMPONENTS`, so a
 * string-only check silently walks into inline code and linkifies it.
 */
const LITERAL_CHILD_TYPES = new Set<unknown>([
  "code",
  "pre",
  "a",
  BASE_MD_COMPONENTS.code,
  BASE_MD_COMPONENTS.pre,
  BASE_MD_COMPONENTS.a,
]);

function linkifyChildren(children: ReactNode, links: Map<string, string>, keyPrefix: string): ReactNode {
  let index = 0;
  return Children.map(children, (child) => {
    if (typeof child === "string") return linkifyText(child, links, `${keyPrefix}-${index++}`);
    if (!isValidElement(child)) return child;
    const type = child.type;
    if (LITERAL_CHILD_TYPES.has(type)) return child;
    const props = child.props as { children?: ReactNode };
    if (props?.children === undefined) return child;
    return cloneElement(child as ReactElement<{ children?: ReactNode }>, {
      children: linkifyChildren(props.children, links, `${keyPrefix}-${index++}`),
    });
  });
}

/** Base markdown components, with file-name lookup enabled in the four prose containers. */
export function createMdComponents(links?: Map<string, string> | null): Components {
  if (!links || links.size === 0) return BASE_MD_COMPONENTS;
  const prose = <K extends "p" | "li" | "td" | "th">(key: K): Components[K] => {
    const base = BASE_MD_COMPONENTS[key]! as unknown as (props: { children?: ReactNode }) => ReactNode;
    return ((props: { children?: ReactNode }) =>
      base({
        ...props,
        children: linkifyChildren(props.children, links, key),
      })) as unknown as Components[K];
  };
  return {
    ...BASE_MD_COMPONENTS,
    p: prose("p"),
    li: prose("li"),
    td: prose("td"),
    th: prose("th"),
  };
}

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

export type ChatMessage = {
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
  /** WP7-h: "ai-generated" on model-written turns. */
  aiDisclosure?: string;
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

export type CapturedSessionAttachment = {
  name: string;
  sizeBytes?: number;
  id?: string;
  /** Canonical /api/files/... URL for inline preview. */
  href?: string;
};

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

export function capturedMessagesToChat(messages: CapturedSessionMessage[]): ChatMessage[] {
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

export function capturedResultsToResultFiles(files: CapturedSessionResultFile[]): ResultFile[] {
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

/**
 * Right-dock TODO steps for the active task session.
 *
 * Priority: captured fixture todo (replay lock) → live/persisted TodoWrite
 * tool_call events in a1Events/traceEvents (+ optional in-flight stream) →
 * plan-approval card steps. Never invents rows when none of those exist.
 */
export function capturedTodoItems(
  session: CapturedBiomniSession | undefined,
  messages: ChatMessage[],
  liveEvents: readonly unknown[] = [],
): CapturedSessionTodo[] {
  return sessionDockTodoItems({
    fixtureTodo: session?.todo,
    messages,
    liveEvents,
  });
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

/** UI-only sentinel for the Biomni-style “Other” free-text choice; never sent on the wire. */
const CLARIFICATION_OTHER_ID = "__clarification_other__";

function ClarificationQuestionControl({
  question,
  answer,
  disabled,
  onChange,
  sectionIndex,
}: {
  question: ClarificationQuestion;
  answer?: ClarificationAnswer;
  disabled?: boolean;
  onChange: (answer: ClarificationAnswer) => void;
  /** 1-based index from `card.questions` order (Biomni numbered sections). */
  sectionIndex: number;
}) {
  const optionIds = answer?.optionIds ?? [];
  const text = answer?.text ?? "";
  const showOther = question.allowCustomAnswer && question.type !== "text";
  // Restore “Other” when the draft is custom text without a catalog option (single),
  // or whenever custom text is present (multiple can coexist with options).
  const [otherOpen, setOtherOpen] = useState(() => {
    if (!showOther) return false;
    const hasText = Boolean(text.trim());
    if (question.type === "single") return hasText && optionIds.length === 0;
    return hasText;
  });
  const otherActive =
    showOther &&
    (otherOpen ||
      (question.type === "single" && optionIds.length === 0 && Boolean(text.trim())) ||
      (question.type === "multiple" && Boolean(text.trim())));

  const emit = (nextOptionIds: string[], nextText: string) => {
    const trimmed = nextText.trim();
    onChange({
      questionId: question.id,
      optionIds: nextOptionIds,
      ...(trimmed ? { text: trimmed } : {}),
    });
  };

  const selectCatalogOption = (id: string) => {
    if (question.type === "single") {
      setOtherOpen(false);
      // Picking a catalog option clears free-text (Other is mutually exclusive).
      emit(optionIds.includes(id) ? [] : [id], "");
      return;
    }
    emit(
      optionIds.includes(id) ? optionIds.filter((v) => v !== id) : [...optionIds, id],
      text,
    );
  };

  const selectOther = () => {
    if (!showOther) return;
    if (question.type === "single") {
      const next = !otherActive;
      setOtherOpen(next);
      emit([], next ? text : "");
      return;
    }
    const next = !otherActive;
    setOtherOpen(next);
    emit(optionIds, next ? text : "");
  };

  const inputType = question.type === "single" ? "radio" : "checkbox";

  return (
    <fieldset className="min-w-0 space-y-2" disabled={disabled}>
      <legend className="text-sm font-medium leading-snug text-foreground">
        {sectionIndex}. {question.title}
        {question.required && <span className="ml-0.5 text-muted-foreground">*</span>}
      </legend>

      {question.type !== "text" && (
        <div className="space-y-1" role="group" aria-label={question.title}>
          {question.options.map((option) => {
            const active = optionIds.includes(option.id);
            return (
              <label
                key={option.id}
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 rounded-md px-1.5 py-1.5 transition-colors hover:bg-muted/60",
                  disabled && "cursor-not-allowed opacity-60",
                )}
              >
                <input
                  type={inputType}
                  name={`clarify-${question.id}`}
                  checked={active}
                  disabled={disabled}
                  onChange={() => selectCatalogOption(option.id)}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"
                />
                <span className="min-w-0">
                  <span className={cn("block text-sm text-foreground", option.recommended && "font-medium")}>
                    {option.label}
                    {option.recommended ? (
                      <span className="ml-1.5 rounded bg-primary/10 px-1 py-px text-[10px] font-medium text-primary">
                        <T>{"推荐"}</T>
                      </span>
                    ) : null}
                  </span>
                  {option.description ? (
                    <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                      {option.description}
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}

          {showOther && (
            <div className="space-y-1.5">
              <label
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 rounded-md px-1.5 py-1.5 transition-colors hover:bg-muted/60",
                  disabled && "cursor-not-allowed opacity-60",
                )}
              >
                <input
                  type={inputType}
                  name={`clarify-${question.id}`}
                  checked={otherActive}
                  disabled={disabled}
                  onChange={selectOther}
                  value={CLARIFICATION_OTHER_ID}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"
                />
                <span className="text-sm text-foreground"><T>{"其他"}</T></span>
              </label>
              {otherActive && (
                <input
                  value={text}
                  disabled={disabled}
                  onChange={(e) => emit(question.type === "single" ? [] : optionIds, e.target.value)}
                  placeholder="请输入自定义回答…"
                  aria-label={`${question.title}（其他）`}
                  className="ml-6 w-[calc(100%-1.5rem)] rounded-md border border-border bg-background px-3 py-1.5 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                />
              )}
            </div>
          )}
        </div>
      )}

      {question.type === "text" && (
        <textarea
          value={text}
          disabled={disabled}
          rows={2}
          onChange={(e) => emit([], e.target.value)}
          placeholder="请输入…"
          className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm leading-normal outline-none transition-colors placeholder:text-muted-foreground focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        />
      )}
    </fieldset>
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
        <div className="rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground" data-clarification-readonly="true">
          <T>{"历史澄清卡为只读记录。"}</T>
        </div>
      ) : (
        <div className="space-y-4">
          {card.questions.map((question, index) => (
            <ClarificationQuestionControl
              key={question.id}
              question={question}
              answer={displayedAnswers.find((entry) => entry.questionId === question.id)}
              disabled={controlsDisabled}
              onChange={setAnswer}
              sectionIndex={index + 1}
            />
          ))}

          {interactive && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={!canSubmit}
                onClick={submit}
                aria-label="Submit"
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

  // Keep useRouter out of the empty state so MessageRow chrome tests can mount
  // isLastAssistant without an App Router provider.
  if (!questions.length) return null;
  return (
    <FollowUpQuestionsPanel
      questions={questions}
      onPick={onPick}
      onDismiss={(question) => setQuestions((prev) => prev.filter((entry) => entry !== question))}
    />
  );
}

function FollowUpQuestionsPanel({
  questions,
  onPick,
  onDismiss,
}: {
  questions: string[];
  onPick?: (question: string) => void;
  onDismiss: (question: string) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [copyingQuestion, setCopyingQuestion] = useState<string | null>(null);

  const askInNewTask = async (question: string) => {
    if (copyingQuestion) return;
    setCopyingQuestion(question);
    try {
      const write = navigator.clipboard?.writeText(question);
      if (write) await write.catch(() => undefined);
    } finally {
      router.push(`/new?prompt=${encodeURIComponent(question)}`);
    }
  };

  return (
    <div className="mt-4 border-t border-border/50 pt-4">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="followup-enter flex w-full items-center justify-between gap-3 rounded-md px-1 py-1 text-left text-muted-foreground transition-colors hover:text-foreground"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Lightbulb className="h-4 w-4 flex-shrink-0" />
          <span className="text-[15px] font-medium"><T>{"后续问题"}</T></span>
        </div>
        <ChevronDown className={cn("h-4 w-4 flex-shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <div className="mt-2">
          <div className="relative max-h-64 overflow-y-auto pr-2">
            {questions.map((question, index) => {
              const copying = copyingQuestion === question;
              const dimmed = Boolean(copyingQuestion) && !copying;
              return (
              <div
                key={question}
                data-testid="follow-up-question"
                aria-busy={copying || undefined}
                className={cn(
                  "followup-enter group relative flex items-center gap-1 border-b border-border/20 bg-primary/5 transition-opacity last:border-b-0 hover:bg-muted/30 motion-reduce:transition-none",
                  dimmed && "pointer-events-none opacity-35",
                )}
                style={{ animationDelay: `${60 + index * 70}ms` }}
              >
                <button
                  type="button"
                  data-testid="follow-up-question-label"
                  onClick={() => onPick?.(question)}
                  disabled={Boolean(copyingQuestion)}
                  className="flex min-w-0 flex-1 items-center gap-2 truncate rounded-md px-2 py-1.5 text-left text-[15px] font-medium tracking-[0.01em] text-foreground"
                >
                  <CornerDownRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
                  <span className="min-w-0 truncate">{question}</span>
                </button>
                {/* Archive: Ask in new task copies the prompt then opens /new?prompt=. */}
                {copying ? (
                  <span data-testid="fork-follow-up-copying" className="flex-shrink-0 px-2 text-xs text-muted-foreground">
                    <T>{"正在复制…"}</T>
                  </span>
                ) : (
                  <button
                    type="button"
                    data-testid="fork-follow-up"
                    aria-label="在新任务中提问"
                    disabled={Boolean(copyingQuestion)}
                    onClick={() => void askInNewTask(question)}
                    className="inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md opacity-0 transition-opacity hover:bg-accent hover:text-accent-foreground group-hover:opacity-100 [&_svg]:size-3.5"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 12h5" />
                      <path d="M8 12c4 0 4-6 8-6h5" />
                      <path d="M8 12c4 0 4 6 8 6h5" />
                      <circle cx="8" cy="12" r="1.6" fill="currentColor" stroke="currentColor" />
                    </svg>
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Dismiss follow-up question"
                  disabled={Boolean(copyingQuestion)}
                  onClick={() => onDismiss(question)}
                  className="inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md opacity-0 transition-opacity hover:bg-accent hover:text-accent-foreground group-hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function isImageAttachment(attachment: CapturedSessionAttachment): boolean {
  return IMAGE_ARTIFACT_RE.test(attachment.name);
}

/** Clipboard write for message chrome; silent when Clipboard API is missing. */
export function copyMessageContent(content: string): void {
  const text = content ?? "";
  if (!text) return;
  const write = navigator.clipboard?.writeText(text);
  if (write) void write.catch(() => undefined);
}

export type MessageVote = "up" | "down" | null;


export function MessageRow({
  message,
  clarificationSubmitting = false,
  clarificationError = null,
  clarificationReadOnly = false,
  onClarificationSubmit,
  executorOpen = false,
  onToggleExecutor,
  onFork,
  forkingMessageId = null,
  onReview,
  onRetry,
  isLastAssistant = false,
  onFollowUp,
  onPreviewAttachment,
  onStartSwarm,
  sessionDetailSource = "trace",
}: {
  message: ChatMessage;
  clarificationSubmitting?: boolean;
  clarificationError?: string | null;
  /** When true, render a saved clarification as a historical read-only record. */
  clarificationReadOnly?: boolean;
  onClarificationSubmit?: (submission: ClarificationSubmission) => void;
  /** The executor split is open for this turn (only one turn at a time). */
  executorOpen?: boolean;
  onToggleExecutor?: (messageId: string) => void;
  onFork?: (messageId: string) => void | Promise<void>;
  /** Active fork target; other rows disable fork while this is set. */
  forkingMessageId?: string | null;
  onReview?: (messageId: string) => void;
  /** Resend / regenerate: TaskShell resends the last user message. */
  onRetry?: () => void;
  isLastAssistant?: boolean;
  onFollowUp?: (question: string) => void;
  /** Biomni: open a pasted/attached image in the middle-column FilePreview. */
  onPreviewAttachment?: (attachment: CapturedSessionAttachment) => void;
  /**
   * Swarm：点消息里的计划卡「按此计划开跑」时把围栏正文交给上层（由它打开侧栏并建计划）。
   * 不传就只读 —— 回放/分享与没有 swarm 的会话都走这条默认。
   */
  onStartSwarm?: (source: string) => void;
  sessionDetailSource?: SessionDetailSource;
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
  // No product thumbs API yet — keep vote local so the chrome is not a fake server success.
  const [vote, setVote] = useState<MessageVote>(null);
  const forkingThis = forkingMessageId === message.id;
  const forkBusy = Boolean(forkingMessageId);
  const planCard = isUser ? null : capturedCardOf(message, "plan-approval");
  const tracesCard = capturedCardOf(message, "traces");
  const sourcesCard = isUser ? null : capturedCardOf(message, "sources");
  const followUpCard = isUser ? null : capturedCardOf(message, "followups");
  const capabilityCard = isUser ? null : capturedCardOf(message, "capability-footer");
  const traceEvents = useMemo(() => normalizeTraceMessage(message, sessionDetailSource), [message, sessionDetailSource]);
  // W2: only names this turn actually produced become links (lookup, never guess).
  const fileLinks = useMemo(() => buildFileLinkMap(message.artifacts ?? []), [message.artifacts]);
  const markdownComponents = useMemo(
    // ```swarm 围栏换成计划卡；解析失败时 withSwarmFence 会退回原始代码块。
    () => withSwarmFence(createMdComponents(fileLinks), { onStart: onStartSwarm }),
    [fileLinks, onStartSwarm],
  );
  const traceSeconds = tracesCard && typeof tracesCard.seconds === "number" ? tracesCard.seconds : undefined;
  const disclosureEnabled = useAiDisclosureEnabled();
  const sourcesFromTrace = traceEvents.reduce((max, event) => (event.kind === "sources" ? Math.max(max, event.count) : max), 0);
  const sourceCount = sourcesCard?.count ?? sourcesFromTrace;
  const hasTrace = traceEvents.length > 0 || Boolean(tracesCard);
  /** Biomni Lab: thinking note + tool rows stay visible before clarification/answer. */
  const traceBlock = hasTrace ? (
    <div className="mt-2">
      <ChatTraceSteps
        events={traceEvents}
        thoughtSeconds={traceSeconds}
        defaultOpen
        footer={
          message.a1Events?.length && onToggleExecutor ? (
            <button
              type="button"
              onClick={() => onToggleExecutor(message.id)}
              className="mt-1 inline-flex items-center gap-1 rounded border border-border/70 bg-card px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted/40"
            >
              <Code2 className="h-3 w-3" aria-hidden="true" />
              {executorOpen ? "折叠执行器" : "在右侧打开执行器"}
            </button>
          ) : null
        }
      />
    </div>
  ) : null;

  if (isUser) {
    return (
      <div className="group w-full">
        <div className="flex items-start justify-end">
          <div className="p-3 rounded-lg bg-sidebar text-foreground max-w-[70%]">
            <div className="min-w-0 break-words [word-break:break-word] [&_hr:last-child]:hidden text-foreground" data-testid="user-message">
              {/* Archive user bubble uses prose sizes but not bioagent-assistant-output. */}
              <div className="prose prose-base max-w-full min-w-0 break-words overflow-wrap-anywhere prose-pre:whitespace-pre-wrap prose-pre:break-words prose-pre:overflow-x-auto prose-code:break-words prose-a:break-all [&_p]:text-[15px] [&_li]:!text-[15px] [&_h1]:!text-[22px] [&_h2]:!text-[19px] [&_h3]:!text-[17px] [&_h4]:!text-[15px] [&_*]:break-words">
                <p className="mb-3 last:mb-0 leading-relaxed break-words overflow-wrap-anywhere">
                  {message.content}
                </p>
              </div>
            </div>
            {message.attachments?.length ? (
              <div className="mt-2 space-y-2" data-user-attachments="true">
                {message.attachments.some(isImageAttachment) ? (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="user-attachment-images">
                    {message.attachments.filter(isImageAttachment).map((attachment) => {
                      const href = attachment.href;
                      const previewSrc = href ? `${href}${href.includes("?") ? "&" : "?"}inline=1` : "";
                      return (
                        <button
                          key={`${attachment.id ?? attachment.name}-img`}
                          type="button"
                          disabled={!href}
                          onClick={() => onPreviewAttachment?.(attachment)}
                          className="group overflow-hidden rounded-lg border border-border/70 bg-card text-left transition-colors hover:border-primary/50 disabled:cursor-default"
                          data-attachment-image={attachment.name}
                        >
                          {previewSrc ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={previewSrc}
                              alt={attachment.name}
                              className="max-h-64 w-full object-contain bg-white"
                              loading="lazy"
                            />
                          ) : (
                            <div className="flex h-24 items-center justify-center bg-muted/40 text-xs text-muted-foreground">
                              {attachment.name}
                            </div>
                          )}
                          <div className="truncate border-t border-border/60 px-2 py-1.5 text-[11px] text-foreground/80">
                            {attachment.name}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {message.attachments.filter((attachment) => !isImageAttachment(attachment)).map((attachment) => (
                    <span key={`${attachment.id ?? attachment.name}-file`} className="inline-flex min-w-0 items-center gap-1">
                      <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{attachment.name}</span>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
            {traceBlock}
          </div>
        </div>
        <div
          data-testid="prompt-actions"
          className="mt-1 flex max-md:opacity-100 items-center justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
        >
          <button
            type="button"
            aria-label={t("message.retry")}
            data-message-action="retry"
            disabled={!onRetry}
            onClick={() => onRetry?.()}
            className={cn(
              "rounded p-1 text-muted-foreground transition-colors",
              onRetry
                ? "cursor-pointer hover:bg-muted/50 hover:text-foreground"
                : "cursor-default opacity-40",
            )}
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label={t("message.copy")}
            data-message-action="copy"
            onClick={() => copyMessageContent(message.content)}
            className="rounded p-1 transition-colors hover:bg-muted/50"
          >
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
          {/* Visible thinking + tool steps come first (Biomni Lab), before reply/clarification. */}
          {traceBlock}

          {message.content?.trim() ? (
            <div
              className={cn(
                "bioagent-assistant-output min-w-0 break-words text-foreground [word-break:break-word] [&_hr:last-child]:hidden",
                traceBlock && "mt-2",
              )}
            >
              <div
                data-testid="streaming-text-root"
                className="prose prose-base max-w-full break-words min-w-0 overflow-wrap-anywhere prose-pre:whitespace-pre-wrap prose-pre:break-words prose-pre:overflow-x-auto prose-code:break-words prose-a:break-all [&_p]:!text-[15px] [&_li]:!text-[15px] [&_h1]:!text-[22px] [&_h2]:!text-[19px] [&_h3]:!text-[17px] [&_h4]:!text-[15px] [&_*]:break-words"
              >
                <ReactMarkdown components={markdownComponents} remarkPlugins={[remarkGfm]}>
                  {message.content}
                </ReactMarkdown>
              </div>
            </div>
          ) : null}

          {planCard ? (
            <PlanApprovalCard
              title={planCard.title}
              status={planCard.status}
              statusLabel={planCard.statusLabel}
              approvedReply={planCard.approvedReply}
            >
              {planCard.bodyMarkdown ? (
                <ReactMarkdown components={markdownComponents} remarkPlugins={[remarkGfm]}>
                  {planCard.bodyMarkdown}
                </ReactMarkdown>
              ) : null}
            </PlanApprovalCard>
          ) : null}

          {disclosureEnabled && shouldShowAiDisclosure(message.role, message.aiDisclosure) ? (
            <p className="mt-2 inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] text-muted-foreground" data-ai-disclosure="true">
              <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
              <T>{aiDisclosureLabel(message.aiDisclosure, "zh")}</T>
            </p>
          ) : null}

          {message.artifacts?.length ? <MessageArtifacts artifacts={message.artifacts} /> : null}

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
          <>
          <div className="mt-2 flex items-center justify-end followup-enter">
            {sourceCount > 0 ? (
              <div className="mr-auto">
                <SourceBadge count={sourceCount} label={sourcesCard?.label} />
              </div>
            ) : null}
            {/* 共享只读任务不传 onReview：评审是写入（会落评审记录），
                服务端按归属人 404，这里干脆不渲染这个半截入口。 */}
            {onReview ? (
              <>
                <button
                  type="button"
                  onClick={() => onReview(message.id)}
                  className="flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <Microscope className="h-3.5 w-3.5" />
                  {t("message.review")}
                </button>
                <div className="mx-1.5 h-4 w-px bg-border/50" />
              </>
            ) : null}
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label={t("message.like")}
                title={t("message.like")}
                aria-pressed={vote === "up"}
                data-message-action="like"
                data-active={vote === "up" ? "true" : "false"}
                onClick={() => setVote((current) => (current === "up" ? null : "up"))}
                className={cn(
                  "cursor-pointer rounded p-1 transition-colors hover:bg-accent",
                  vote === "up" ? "text-primary" : "text-muted-foreground",
                )}
              >
                <ThumbsUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label={t("message.dislike")}
                title={t("message.dislike")}
                aria-pressed={vote === "down"}
                data-message-action="dislike"
                data-active={vote === "down" ? "true" : "false"}
                onClick={() => setVote((current) => (current === "down" ? null : "down"))}
                className={cn(
                  "cursor-pointer rounded p-1 transition-colors hover:bg-accent",
                  vote === "down" ? "text-primary" : "text-muted-foreground",
                )}
              >
                <ThumbsDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label={t("message.copy")}
                title={t("message.copy")}
                data-message-action="copy"
                onClick={() => copyMessageContent(message.content)}
                className="rounded p-1 transition-colors hover:bg-muted/50"
              >
                <Copy className="h-3 w-3 text-muted-foreground" />
              </button>
            </div>
            <div className="mx-1.5 h-4 w-px bg-border/50" />
            {forkingThis ? (
              <span
                data-testid="fork-from-here-copying"
                aria-busy="true"
                className="inline-flex h-7 items-center px-2 text-xs text-muted-foreground"
              >
                {t("message.newTaskFromHereCopying")}
              </span>
            ) : (
              <span className="inline-flex" data-state="closed">
                <button
                  type="button"
                  data-testid="fork-from-here"
                  aria-label={t("message.newTaskFromHere")}
                  title={t("message.newTaskFromHereTooltip")}
                  disabled={forkBusy}
                  onClick={() => {
                    if (forkBusy || !onFork) return;
                    void onFork(message.id);
                  }}
                  className={cn(
                    "flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                    forkBusy && "pointer-events-none",
                  )}
                >
                  {/* Biomni archive fork glyph (not lucide-git-fork). */}
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 12h5" />
                    <path d="M8 12c4 0 4-6 8-6h5" />
                    <path d="M8 12c4 0 4 6 8 6h5" />
                    <circle cx="8" cy="12" r="1.6" fill="currentColor" stroke="currentColor" />
                  </svg>
                  {t("message.newTaskFromHere")}
                </button>
              </span>
            )}
          </div>
          {forkingThis ? (
            <div
              aria-hidden="true"
              data-testid="fork-cut-marker"
              className="fork-cut-in pointer-events-none relative -mx-3 h-0"
            >
              <div data-testid="fork-cut-hairline" className="absolute inset-x-0 top-1 h-px bg-border" />
            </div>
          ) : null}
          </>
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

