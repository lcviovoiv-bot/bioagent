"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Paperclip, Sparkles, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { Button, Card, Chip, EmptyState, Input, ScrollShadow, Typography } from "./native-ui";
import { toast } from "sonner";
import { USER_KEY, authHeaders } from "@/lib/client-auth";
import { AGENT_SELF_INTRO } from "@/lib/brand";
import { streamZhisheng, type ProgressStage, type ThinkingStep } from "@/lib/agent/stream-client";
import { describeDuplicates, uploadFiles } from "@/lib/uploads/client";
import { METHOD_LABEL } from "@/lib/uploads/strategy";
import { ComposerAddMenu } from "@/components/workbench/ComposerAddMenu";
import { groupCatalogItemsByDomain, type BioAgentDomain } from "@/lib/pipelines/catalog";
import {
  WORKBENCH_MODE_HINTS,
  WORKBENCH_MODE_LABELS,
  type WorkbenchMode,
} from "@/lib/workbench/mode";
import { CONFIRM_COPY } from "@/lib/plan/status";
import { summaryFromPlanCard } from "@/lib/plan/summary";
import { useRunEvents } from "@/lib/agent/use-run-events";
import { runEventContent, RUN_EVENT_TERMINAL, type ProjectedRunEvent } from "@/lib/agent/run-event-format";
import { rewritePlanMarkdownTables } from "@/lib/plan/present";
import { PlanSummaryList } from "@/components/workbench/PlanSummaryList";
import { T } from "@/lib/i18n";

/** Run lifecycle labels for the in-chat start card. */
const RUN_STATUS_LABELS: Record<string, string> = {
  queued: "已排队",
  approving: "提交中",
  running: "执行中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  funding_unknown: "计费待核对",
};

type PipelineItem = {
  id: string;
  name: string;
  description: string;
  comingSoon?: boolean;
  /** False for placeholder SKUs that cannot finish a real run. */
  billable?: boolean;
  runnable?: boolean;
  priceCopy?: string;
  domain?: BioAgentDomain;
};

function pipelinePickable(item: PipelineItem) {
  if (item.comingSoon) return false;
  if (item.runnable === false || item.billable === false) return false;
  return true;
}

type DataQaItem = {
  name: string;
  detectedKind?: string;
  summary?: string;
  issues?: { level: string; message: string }[];
};

type Card = {
  kind: string;
  plan?: {
    id: string;
    name: string;
    estimateCredits: string;
    steps: string[];
    status?: string;
    pipelineId?: string;
    estimateFen?: number;
    params?: Record<string, unknown>;
  };
  headline?: string;
  readyFor?: string[];
  text?: string;
  items?: Array<PipelineItem | DataQaItem>;
  docs?: { id: string; title: string; snippet: string }[];
  pipelineId?: string;
  name?: string;
  reason?: string;
  sampleCount?: number;
  params?: Record<string, unknown>;
  runId?: string;
  status?: string;
};

type Msg = {
  id: string;
  role: "user" | "assistant" | "run_event";
  content: string;
  cards?: Card[];
  /** Visible reasoning emitted between tool rounds; display-only. */
  thinking?: ThinkingStep[];
};

/**
 * Biomni shows its `<think>` block before each action. BioAgent receives the
 * equivalent as separate thinking events, so the transcript keeps that log
 * instead of discarding it when the turn completes.
 */
function ThinkingProcess({
  steps,
  live = false,
  className = "",
}: {
  steps: ThinkingStep[];
  live?: boolean;
  className?: string;
}) {
  if (!steps.length) return null;
  return (
    <details
      open={live}
      className={`mt-2 rounded-lg border border-border/70 bg-background/60 px-2 py-1.5 ${className}`}
    >
      <summary className="flex cursor-pointer select-none items-center gap-1.5 text-[11px] text-muted-foreground">
        <span><T>{"思考过程"}</T></span>
        <span className="tabular-nums">· {steps.length} <T>{"步"}</T></span>
      </summary>
      <div className="mt-1.5 space-y-2 border-t border-border/60 pt-1.5">
        {steps.map((step, i) => (
          <div key={`${step.round}-${i}`}>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
              <T>{"第"}</T>{step.round + 1} <T>{"轮"}</T></div>
            <div className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/90">
              {step.text}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}

function isPipelineItem(item: PipelineItem | DataQaItem): item is PipelineItem {
  return "id" in item && typeof item.id === "string";
}

function PlanCardSteps({ plan }: { plan: NonNullable<Card["plan"]> }) {
  const summary = summaryFromPlanCard(plan);
  if (!summary?.steps.length) return null;
  return <PlanSummaryList summary={summary} title="计划步骤" showEstimate={false} framed={false} />;
}

/**
 * Live half of the "conversation is the log" bridge: subscribe to the newest
 * run's durable SSE and hand each event to the transcript. The server projects
 * the same events on reload, so nothing is lost if this component unmounts.
 */
function RunEventFeed({ runId, onEvent }: { runId: string; onEvent: (event: ProjectedRunEvent) => void }) {
  const { events } = useRunEvents(runId);
  const delivered = useRef<Set<number>>(new Set());
  useEffect(() => {
    for (const event of events) {
      if (delivered.current.has(event.seq)) continue;
      delivered.current.add(event.seq);
      onEvent({
        id: `runev_${runId}_${event.seq}`,
        role: "run_event",
        content: runEventContent(event.seq, event.type, event.payload),
        createdAt: "",
        cards: [],
        type: event.type,
      });
    }
  }, [events, runId, onEvent]);
  return null;
}

const ANALYSIS_CHIPS = [
  "帮我分析肺癌空间单细胞数据，找出免疫抑制微环境",
  "规划 ChIP-seq",
  "做单细胞 RNA-Seq 分析",
];

/**
 * Where the active thread id is remembered. Namespaced by account so two users
 * sharing a browser never resume each other's conversation.
 */
function cidStorageKey() {
  if (typeof window === "undefined") return "";
  return `zs_chatCid:${localStorage.getItem(USER_KEY) || "anon"}`;
}

/**
 * Send affordance: a single upward arrow, mirroring WorkBuddy's composer. Kept
 * as a line icon (currentColor) so it inherits the button's foreground.
 */
function ArrowUp({ className = "" }: { className?: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M8 13.5V3" />
      <path d="m3.5 7.5 4.5-4.5 4.5 4.5" />
    </svg>
  );
}

/** Disclosure caret, 11px so it sits on the text baseline of a body-xs row. */
function ChevronDown({ className = "" }: { className?: string }) {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="m4 6 4 4 4-4" />
    </svg>
  );
}

/**
 * A catalog result inside a chat turn. The list is long (every pipeline the
 * workspace can run, grouped by domain), so it ships collapsed into a single
 * summary row — otherwise one 「有哪些分析项目」 question buries the rest of the
 * conversation. The count keeps the folded row informative.
 */
function PipelineCards({
  items,
  onPick,
}: {
  items: PipelineItem[];
  onPick: (item: PipelineItem) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2 rounded-lg border border-border bg-background">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-2 text-left hover:bg-muted/60"
      >
        <span
          className={`shrink-0 text-muted-foreground transition-transform duration-150 ${
            open ? "rotate-0" : "-rotate-90"
          }`}
        >
          <ChevronDown />
        </span>
        <Typography type="body-xs" weight="medium">
          <T>{"分析项目目录"}</T></Typography>
        <Typography type="body-xs" color="muted" className="ml-auto shrink-0 tabular-nums">
          {items.length}
        </Typography>
      </button>
      {open ? (
        <div className="space-y-2 border-t border-border p-2">
          {groupCatalogItemsByDomain(items).map((g) => (
            <div key={g.domain}>
              <Typography type="body-xs" color="muted" className="mb-1">
                {g.label}
              </Typography>
              <div className="space-y-1">
                {g.items.map((item) => {
                  const pickable = pipelinePickable(item);
                  return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onPick(item)}
                    className={
                      pickable
                        ? "block w-full rounded-lg border border-border bg-background px-2 py-2 text-left text-foreground hover:border-sky-500"
                        : "block w-full cursor-not-allowed rounded-lg border border-border bg-muted/40 px-2 py-2 text-left text-muted-foreground"
                    }
                  >
                    <Typography type="body-xs">{item.name}</Typography>
                    <Typography type="body-xs" color="muted" className="mt-0.5">
                      {item.priceCopy || item.name}
                    </Typography>
                  </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ChatPane({
  mode,
  reviseNonce,
  /** Bumped by the shell's 「新建分析」 button to open a fresh conversation. */
  newThreadNonce,
  /** Shell asks the pane to open a remembered task (left rail click). */
  loadConversationId = "",
  /** Bumped together with `loadConversationId` so re-clicking replays again. */
  loadConversationNonce = 0,
  focusPlanId = "",
  focusPlanStatus = "",
  onPlan,
  onPlanLocked,
  onPlanApproved,
  onNeedLogin,
  /** Fired once when a brand-new thread gets its id, so the rail can list it. */
  onThreadCreated,
  /** Fired after a remembered thread is replayed, with the plan it carried. */
  onThreadRestored,
  /** Fired after a drag-and-drop upload lands, so the file panel can refresh. */
  onFilesChanged,
}: {
  mode: WorkbenchMode;
  reviseNonce?: number;
  /** Bumped by the shell to start a new thread; see the effect below. */
  newThreadNonce?: number;
  /** Conversation to replay; paired with `loadConversationNonce`. */
  loadConversationId?: string;
  /** Bumped per rail click so the same id can be re-opened after edits. */
  loadConversationNonce?: number;
  /** Plan the right dock is showing, so 「确认计划」can lock it. */
  focusPlanId?: string;
  focusPlanStatus?: string;
  onPlan: (id: string) => void;
  onPlanLocked: (id: string) => void;
  onPlanApproved?: (id: string) => void;
  onNeedLogin: () => void;
  onThreadCreated?: (conversationId: string) => void;
  onThreadRestored?: (info: { conversationId: string; planId: string }) => void;
  onFilesChanged?: () => void | Promise<void>;
}) {
  const router = useRouter();
  const notifyFilesChanged = useCallback(async () => {
    await onFilesChanged?.();
    window.dispatchEvent(new Event("bioagent:files-changed"));
  }, [onFilesChanged]);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
  const [selectedSkill, setSelectedSkill] = useState<{ id: string; name: string } | null>(null);
  const [cid, setCid] = useState("");
  const [loading, setLoading] = useState(false);
  /** Run whose events stream into this transcript (newest run card in the thread). */
  const liveRunId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const cards = messages[i].cards ?? [];
      for (let j = cards.length - 1; j >= 0; j -= 1) {
        const card = cards[j];
        if (card.kind === "run" && card.runId) return card.runId;
      }
    }
    return "";
  }, [messages]);
  /** Append one event line; the id is `runev_<run>_<seq>`, so a replay dedupes. */
  const appendRunEvent = useCallback((event: ProjectedRunEvent) => {
    setMessages((prev) => {
      if (prev.some((message) => message.id === event.id)) return prev;
      const terminal = event.type ? RUN_EVENT_TERMINAL.has(event.type) : false;
      const next = terminal
        ? prev.map((message) => {
            const runId = message.cards?.find((card) => card.kind === "run")?.runId;
            if (!runId || !event.id.startsWith(`runev_${runId}_`)) return message;
            return { ...message, cards: message.cards?.map((card) => (card.kind === "run" ? { ...card, status: event.type } : card)) };
          })
        : prev;
      return [...next, event];
    });
  }, []);
  /** Draft or locked plan this thread is talking about. */
  const [activePlan, setActivePlan] = useState<{ id: string; status: string } | null>(null);
  /** True while the stored thread is being replayed, so the greeting does not flash. */
  const [restoring, setRestoring] = useState(true);
  /** Live progress stages for the in-flight turn (BioMaster "thinking" parity). */
  const [progress, setProgress] = useState<ProgressStage[]>([]);
  /** Visible reasoning from the in-flight turn, mirrored into the final message. */
  const [liveThinking, setLiveThinking] = useState<ThinkingStep[]>([]);
  const thinkingRef = useRef<ThinkingStep[]>([]);
  const streamRef = useRef<{ abort: () => void } | null>(null);
  /**
   * Bumped every time a new thread starts. An in-flight reply captures this
   * value and refuses to commit once it changed, so switching threads
   * mid-stream cannot drop a stale answer into the fresh conversation.
   */
  const threadEpochRef = useRef(0);
  /** The message viewport — HeroUI ScrollShadow forwards `ref` to its div. */
  const listRef = useRef<HTMLDivElement>(null);
  /** True while a file is dragged over the pane, to show the drop hint. */
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  /**
   * dragenter/dragleave also fire for every child the pointer crosses, so a
   * plain boolean flickers as the cursor moves across messages. Counting the
   * enters and leaves keeps the hint stable until the drag really leaves.
   */
  const dragDepthRef = useRef(0);

  const addAttachedFiles = useCallback((names: string[]) => {
    const clean = names.map((n) => n.trim()).filter(Boolean);
    if (!clean.length) return;
    setAttachedFiles((prev) => [...new Set([...prev, ...clean])]);
  }, []);

  /** Only react to actual file drags, not to text selections dragged in. */
  function isFileDrag(e: React.DragEvent) {
    return Array.from(e.dataTransfer?.types ?? []).includes("Files");
  }

  /**
   * Drop-to-upload on the conversation pane.
   *
   * The only drop zone used to be the file panel on the right, yet the agent
   * already told users 「请先把论文 PDF 上传到中间栏（拖拽即可）」 — a promise
   * the middle column could not keep. Feedback is a toast only: the transcript
   * stays a record of the conversation, not of file bookkeeping.
   */
  async function handleDrop(e: React.DragEvent) {
    dragDepthRef.current = 0;
    setDragOver(false);
    if (!isFileDrag(e)) return;
    e.preventDefault();
    const dropped = Array.from(e.dataTransfer.files ?? []);
    if (!dropped.length) return;

    setUploading(true);
    const toastId = toast.loading(`正在上传 ${dropped.length} 个文件…`);
    try {
      const result = await uploadFiles(dropped);
      await notifyFilesChanged?.();
      if (result.uploaded.length) {
        const methods = [...new Set(result.uploaded.map((f) => METHOD_LABEL[f.method]))].join(" / ");
        toast.success(`已上传 ${result.uploaded.length} 个文件 · ${methods}`, { id: toastId });
        // 内容去重命中：服务端不会新增条目，得说明白，否则看着像上传没生效。
        const notice = describeDuplicates(result.uploaded);
        if (notice) toast.info(notice);
      } else {
        toast.dismiss(toastId);
      }
      if (result.failed.length) {
        const first = result.failed[0];
        toast.error(`${result.failed.length} 个文件上传失败：${first.name} — ${first.error}`);
      }
    } finally {
      setUploading(false);
    }
  }

  /**
   * Follow the newest message — but only after the *user* sends one. Assistant
   * turns and live progress stay put on purpose: a long reply (plus the
   * catalog card that can ride along with it) would otherwise drag the
   * viewport out from under someone still reading the answer, and chasing a
   * streamed reply is exactly the jitter the user asked us to drop.
   */
  useEffect(() => {
    const el = listRef.current;
    const last = messages[messages.length - 1];
    if (!el || last?.role !== "user") return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (!focusPlanId) return;
    setActivePlan((prev) => {
      if (prev?.id === focusPlanId && prev.status) return prev;
      return { id: focusPlanId, status: focusPlanStatus || "" };
    });
  }, [focusPlanId, focusPlanStatus]);

  useEffect(() => {
    if (!reviseNonce) return;
    void send("根据日志修订计划");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once per nonce
  }, [reviseNonce]);

  /**
   * The shell's 「新建分析」 raises this nonce. Reusing the same trigger shape
   * as `reviseNonce` keeps one idiom for "the container wants the pane to do
   * something" instead of threading an imperative ref out of the child.
   */
  useEffect(() => {
    if (!newThreadNonce) return;
    startNewThread();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once per nonce
  }, [newThreadNonce]);

  // Kept in a ref so replaying a thread never re-runs just because the shell
  // re-created its callback on a later render.
  const onThreadRestoredRef = useRef(onThreadRestored);
  useEffect(() => {
    onThreadRestoredRef.current = onThreadRestored;
  }, [onThreadRestored]);

  /**
   * Replay a stored thread into the view.
   *
   * `cid` used to live only in component state, so every refresh silently began
   * a brand-new conversation — the transcript was in the database all along, it
   * was just never read back. The id is now persisted per account and prior
   * turns are replayed, both on mount and when the left rail picks a task.
   */
  const restoreThread = useCallback(async (id: string, adoptEmpty = false) => {
    setRestoring(true);
    try {
      const res = await fetch(`/api/chat?conversationId=${encodeURIComponent(id)}`, {
        headers: authHeaders(),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        messages?: { id: string; role: string; content: string; cards?: Card[]; thinking?: ThinkingStep[] }[];
        conversationExists?: boolean;
      };
      // Adopt the id only once it proved readable. If the thread was deleted or
      // belongs to another account the GET comes back empty, and we start clean
      // rather than posting turns into a conversation we cannot see.
      if (!data.messages?.length) {
        // Exception: a rail-driven load of an existing but empty thread
        // (continue-this-analysis just attached an orphan plan). Adopt it so
        // the next turn posts into that conversation instead of forking a new
        // one — but only when the server confirmed it exists and is ours.
        if (adoptEmpty && data.conversationExists) {
          setCid(id);
          const key = cidStorageKey();
          if (key) localStorage.setItem(key, id);
          setMessages([]);
          setProgress([]);
          setActivePlan(null);
          onThreadRestoredRef.current?.({ conversationId: id, planId: "" });
        }
        return;
      }
      setCid(id);
      const key = cidStorageKey();
      if (key) localStorage.setItem(key, id);
      const restored = data.messages.map((m) => ({
        id: m.id,
        role:
          m.role === "assistant"
            ? ("assistant" as const)
            : m.role === "run_event"
              ? ("run_event" as const)
              : ("user" as const),
        content: m.content,
        cards: m.cards,
        ...(m.thinking?.length ? { thinking: m.thinking } : {}),
      }));
      setMessages(restored);
      setProgress([]);
      setLoading(false);
      let carried: { id: string; status: string } | null = null;
      for (let i = restored.length - 1; i >= 0; i--) {
        const plan = restored[i].cards?.find((c) => c.kind === "plan")?.plan;
        if (plan?.id) {
          carried = { id: plan.id, status: plan.status || "" };
          break;
        }
      }
      setActivePlan(carried);
      onThreadRestoredRef.current?.({ conversationId: id, planId: carried?.id || "" });
    } catch {
      /* A failed restore just means a fresh thread. */
    } finally {
      setRestoring(false);
    }
  }, []);

  /** Resume the remembered thread on mount. */
  useEffect(() => {
    const key = cidStorageKey();
    const saved = key ? localStorage.getItem(key) : null;
    if (!saved) {
      setRestoring(false);
      return;
    }
    void restoreThread(saved);
  }, [restoreThread]);

  /**
   * The left rail picked a remembered task. Retire anything still streaming
   * first, then replay that thread here.
   */
  useEffect(() => {
    if (!loadConversationNonce || !loadConversationId) return;
    threadEpochRef.current += 1;
    streamRef.current?.abort();
    streamRef.current = null;
    void restoreThread(loadConversationId, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once per nonce
  }, [loadConversationNonce]);

  /** Start a clean thread — the only way to leave the remembered context. */
  function startNewThread() {
    // Retire whatever is still streaming first: without this epoch bump its
    // tail would land in the thread the user just opened.
    threadEpochRef.current += 1;
    streamRef.current?.abort();
    streamRef.current = null;
    const key = cidStorageKey();
    if (key) localStorage.removeItem(key);
    setCid("");
    setMessages([]);
    setProgress([]);
    setActivePlan(null);
    setLoading(false);
  }

  async function pickPipeline(item: PipelineItem) {
    if (!pipelinePickable(item)) {
      toast.message("暂未开放", {
        description: `${item.name} 尚未接入真实计算。请选用 Plot Agent、Bulk RNA-Seq 或 BioAgent 多智能体。`,
      });
      return;
    }
    const res = await fetch("/api/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ pipelineId: item.id, conversationId: cid || undefined }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "无法起草计划");
      return;
    }
    onPlan(data.plan.id);
    setActivePlan({ id: data.plan.id, status: "draft" });
    toast.success(`已起草「${item.name}」`);
  }

  async function upgradeDraft(card: Card) {
    if (!card.pipelineId) return;
    const res = await fetch("/api/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({
        pipelineId: card.pipelineId,
        sampleCount: card.sampleCount,
        params: card.params,
        conversationId: cid || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "无法升级为草案");
      return;
    }
    onPlan(data.plan.id);
    setActivePlan({ id: data.plan.id, status: "draft" });
    // Starting is the default outcome: a draft the user just asked for should
    // not wait for a second click.
    await startPlan(data.plan.id);
  }

  /**
   * Start a plan from the conversation: lock (idempotent) then submit.
   * Same endpoints as the right dock, so there is one billing path.
   */
  async function startPlan(planId: string): Promise<boolean> {
    const locked = await fetch(`/api/plans/${planId}/lock`, { method: "POST", headers: authHeaders() });
    if (!locked.ok && locked.status !== 409) {
      const data = await locked.json().catch(() => ({}));
      toast.error(data.error || "无法锁定计划");
      return false;
    }
    const res = await fetch(`/api/plans/${planId}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error || "提交执行失败");
      return false;
    }
    onPlanApproved?.(planId);
    toast.success("已提交执行，积分已预冻结。");
    return true;
  }

  async function send(text: string) {
    const typed = text.trim();
    if (!typed || loading) return;
    const query = [
      selectedSkill ? `[技能] ${selectedSkill.id}` : "",
      attachedFiles.length ? `[已上传文件] ${attachedFiles.join("、")}` : "",
      typed,
    ].filter(Boolean).join("\n");
    const epoch = threadEpochRef.current;
    setInput("");
    setAttachedFiles([]);
    setSelectedSkill(null);
    // Appending the user turn is what drives the auto-scroll effect below;
    // assistant turns deliberately do not move the viewport.
    setMessages((m) => [...m, { id: crypto.randomUUID(), role: "user", content: query }]);
    setLoading(true);
    setProgress([]);
    thinkingRef.current = [];
    setLiveThinking([]);

    // Accumulate the turn, then commit one assistant message on completion so
    // the streamed reply/cards land atomically.
    let finalReply = "";
    let finalCards: Card[] = [];

    const finish = () => {
      // A newer thread took over while this reply streamed — drop the answer
      // rather than appending it to a conversation the user already left.
      if (threadEpochRef.current !== epoch) return;
      setMessages((m) => {
        if (!finalReply && !finalCards.length) return m;
        const thinking = thinkingRef.current;
        return [...m, {
          id: crypto.randomUUID(),
          role: "assistant",
          content: finalReply,
          cards: finalCards,
          ...(thinking.length ? { thinking } : {}),
        }];
      });
      if (finalCards.length) {
        const plan = (finalCards as Card[]).find((c) => c.kind === "plan")?.plan;
        if (plan?.id) {
          setActivePlan({ id: plan.id, status: plan.status || "" });
          if (plan.status === "locked") onPlanLocked(plan.id);
          else if (plan.status === "confirmed" || plan.status === "confirming") onPlanApproved?.(plan.id);
          else onPlan(plan.id);
        }
      }
      setLoading(false);
      setProgress([]);
      setLiveThinking([]);
      thinkingRef.current = [];
      streamRef.current = null;
    };

    streamRef.current = streamZhisheng(
      { query, conversationId: cid, mode, planId: activePlan?.id || undefined, skills: selectedSkill ? [selectedSkill.id] : undefined },
      {
        onStage: (s) =>
          setProgress((prev) => {
            // Mark prior stages done as the next one arrives.
            const settled = prev.map((p) => ({ ...p, done: true }));
            return [...settled, s];
          }),
        onThinking: (step) => {
          thinkingRef.current = [...thinkingRef.current, step];
          setLiveThinking(thinkingRef.current);
        },
        onReply: (r) => {
          finalReply = r;
        },
        onCards: (cards) => {
          finalCards = cards as Card[];
        },
        onDone: (payload) => {
          if (payload.conversationId) {
            // First id for this thread: tell the rail so the task shows up
            // immediately instead of waiting for the next refresh.
            if (!cid) onThreadCreated?.(payload.conversationId);
            setCid(payload.conversationId);
            const key = cidStorageKey();
            if (key) localStorage.setItem(key, payload.conversationId);
          }
          finish();
        },
        onError: (message) => {
          toast.error(message.message);
          finish();
        },
      },
    );
  }

  return (
    <section
      className="relative flex min-h-0 flex-col border-r border-border bg-background text-foreground"
      onDragEnter={(e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setDragOver(true);
      }}
      onDragOver={(e) => {
        // Without preventDefault on dragover the browser refuses the drop and
        // opens the file instead, navigating away from the workbench.
        if (!isFileDrag(e)) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!isFileDrag(e)) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragOver(false);
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      {dragOver ? (
        <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-sky-500 bg-sky-50/90 dark:bg-slate-900/90">
          <Typography type="body-sm" className="text-sky-700 dark:text-sky-300">
            {uploading ? "正在上传…" : "松手即上传到本项目（PDF / Word / Excel / PPT / 图片 / 表格 / FASTQ）"}
          </Typography>
        </div>
      ) : null}
      <div className="flex items-baseline gap-2 border-b border-border px-3 py-2">
        <Typography type="body-xs" color="muted" className="uppercase tracking-wider">
          <T>{"智生对话"}</T></Typography>
        <Typography type="body-xs" className="text-sky-700 dark:text-sky-300">
          · {WORKBENCH_MODE_LABELS[mode]}
        </Typography>
        {messages.length > 0 ? (
          <button
            type="button"
            onClick={startNewThread}
            className="ml-auto shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <T>{"新对话"}</T></button>
        ) : null}
      </div>
      <ScrollShadow
        ref={listRef}
        className="min-h-0 flex-1 space-y-3 p-3"
        hideScrollBar={false}
      >
        {/* Held back until the stored thread has been replayed, so the greeting
            never flashes over history that is about to arrive. */}
        {!restoring && messages.length === 0 && (
          <div className="rounded-xl border border-border bg-card p-4">
            <Typography.Paragraph weight="medium">{AGENT_SELF_INTRO}</Typography.Paragraph>
            <Typography.Paragraph size="sm" color="muted" className="mt-2">
              {WORKBENCH_MODE_HINTS[mode]}
            </Typography.Paragraph>
            <div className="mt-3 flex flex-wrap gap-2">
              {ANALYSIS_CHIPS.map((q) => (
                <Button
                  key={q}
                  size="sm"
                  variant="secondary"
                  className="bg-sky-50 text-sky-700 hover:bg-sky-100 dark:bg-sky-500/10 dark:text-sky-300 dark:hover:bg-sky-500/20"
                  onPress={() => void send(q)}
                >
                  {q}
                </Button>
              ))}
            </div>
          </div>
        )}
        {liveRunId ? <RunEventFeed key={liveRunId} runId={liveRunId} onEvent={appendRunEvent} /> : null}
        {messages.map((m) => {
          if (m.role === "run_event") {
            return (
              <div
                key={m.id}
                className="flex items-start gap-2 rounded-md bg-muted/40 px-2 py-1 font-mono text-[11px] leading-relaxed text-muted-foreground"
              >
                <span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-emerald-500" aria-hidden />
                <span className="min-w-0 whitespace-pre-wrap break-words">{m.content}</span>
              </div>
            );
          }
          return (
          <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
            <div
              className={
                m.role === "user"
                  ? "max-w-[90%] rounded-2xl bg-sky-600 px-3 py-2 text-white"
                  : "max-w-[95%] rounded-2xl bg-muted px-3 py-2 text-foreground"
              }
            >
              {m.role === "user" ? (
                <Typography.Paragraph size="sm" className="text-white">
                  {m.content}
                </Typography.Paragraph>
              ) : (
                /* The LLM replies in structured markdown (numbered steps, bold,
                   bullets) — render it instead of collapsing newlines into one
                   dense paragraph. Styling lives in `.chat-markdown`
                   (globals.css): the equivalent arbitrary-variant chain
                   produced invalid escaped selectors in the CSS build. */
                <div className="chat-markdown">
                  <ReactMarkdown>{rewritePlanMarkdownTables(m.content)}</ReactMarkdown>
                </div>
              )}
              {m.role === "assistant" && m.thinking?.length ? (
                <ThinkingProcess steps={m.thinking} />
              ) : null}
              {m.cards?.map((c, i) => {
                if (c.kind === "plan" && c.plan) {
                  return (
                    <div
                      key={i}
                      className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-2 py-2 text-xs text-sky-800 dark:border-sky-700/50 dark:bg-slate-950 dark:text-sky-200"
                    >
                      <button type="button" className="block w-full text-left" onClick={() => onPlan(c.plan!.id)}>
                        <T>{"计划"}</T>{c.plan.name} <T>{"· 预估"}</T>{c.plan.estimateCredits} <T>{"积分"}</T></button>
                      <PlanCardSteps plan={c.plan} />
                      {c.plan.status === "confirmed" || c.plan.status === "confirming" ? (
                        <div className="mt-2 rounded-md bg-emerald-100 py-1.5 text-center text-xs font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
                          {CONFIRM_COPY.approved}
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="mt-2 w-full rounded-md bg-sky-700 py-1.5 text-xs font-medium text-white hover:bg-sky-800"
                          onClick={() => void startPlan(c.plan!.id)}
                        >
                          {CONFIRM_COPY.approveButton}
                        </button>
                      )}
                    </div>
                  );
                }
                if (c.kind === "run") {
                  return (
                    <div
                      key={i}
                      className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-2 text-xs text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-100"
                    >
                      <T>{"A1 运行"}</T>{(c.runId || "").slice(0, 8)} ·{" "}
                      {c.status && RUN_EVENT_TERMINAL.has(c.status)
                        ? RUN_STATUS_LABELS[c.status] ?? c.status
                        : "已提交，日志见下方"}
                    </div>
                  );
                }
                if (c.kind === "upgrade_draft" && c.pipelineId) {
                  return (
                    <button
                      key={i}
                      type="button"
                      className="mt-2 block w-full rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-2 text-left text-xs text-emerald-900 dark:border-emerald-700/50 dark:bg-emerald-950/40 dark:text-emerald-100"
                      onClick={() => void upgradeDraft(c)}
                    >
                      <T>{"升级为草案 ·"}</T>{c.name || "分析计划"}
                      <Typography type="body-xs" className="mt-0.5 opacity-80">
                        {c.reason}
                      </Typography>
                    </button>
                  );
                }
                if (c.kind === "data_qa") {
                  return (
                    <div
                      key={i}
                      className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2 py-2 text-amber-900 dark:border-amber-800/60 dark:bg-background dark:text-amber-100/90"
                    >
                      <Typography type="body-xs" weight="medium" className="text-amber-800 dark:text-amber-200">
                        {c.headline || "数据体检"}
                      </Typography>
                      {c.readyFor?.length ? (
                        <Typography type="body-xs" className="mt-1 text-emerald-700 dark:text-emerald-300">
                          <T>{"可继续："}</T>{c.readyFor.join("、")}
                        </Typography>
                      ) : null}
                      <ul className="mt-1 space-y-1">
                        {(c.items || []).filter((it): it is DataQaItem => "name" in it).map((it) => (
                          <li key={it.name}>
                            <Typography type="body-xs">
                              {it.name} · {it.detectedKind}
                            </Typography>
                            <Typography type="body-xs" color="muted">
                              {it.summary}
                            </Typography>
                            {(it.issues || [])
                              .filter((issue) => issue.level !== "info")
                              .slice(0, 4)
                              .map((issue) => (
                                <Typography
                                  key={issue.message}
                                  type="body-xs"
                                  className={
                                    issue.level === "error"
                                      ? "text-rose-600 dark:text-rose-300"
                                      : "text-amber-700 dark:text-amber-200/80"
                                  }
                                >
                                  {issue.message}
                                </Typography>
                              ))}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                }
                if (c.kind === "notice" && c.text) {
                  return (
                    <div
                      key={i}
                      className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2 py-2 dark:border-amber-700/60 dark:bg-amber-950/50"
                    >
                      <Typography type="body-xs" className="text-amber-900 dark:text-amber-100">
                        {c.text}
                      </Typography>
                    </div>
                  );
                }
                if (c.kind === "citations" && c.docs?.length) {
                  return (
                    <div key={i} className="mt-2 flex flex-wrap gap-1">
                      {c.docs.map((d) => (
                        <Chip key={d.id} size="sm" variant="secondary" title={d.snippet}>
                          <T>{"依据 ·"}</T>{d.title}
                        </Chip>
                      ))}
                    </div>
                  );
                }
                if (c.kind === "pipelines" && c.items?.length) {
                  const catalogItems = c.items.filter(isPipelineItem);
                  if (!catalogItems.length) return null;
                  return (
                    <PipelineCards
                      key={i}
                      items={catalogItems}
                      onPick={(item) => void pickPipeline(item)}
                    />
                  );
                }
                return null;
              })}
            </div>
          </div>
          );
        })}
        {/* Thinking-process stream (BioMaster status-card parity). */}
        {loading && (
          <div className="rounded-xl border border-border bg-card px-3 py-2">
            <Typography type="body-xs" color="muted" className="uppercase tracking-wider">
              <T>{"智生工作中"}</T></Typography>
            <ThinkingProcess steps={liveThinking} live className="mt-1.5" />
            <ol className="mt-1.5 space-y-1">
              {progress.length === 0 ? (
                <li className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="inline-block size-1.5 animate-pulse rounded-full bg-primary" />
                  <T>{"正在理解你的请求…"}</T></li>
              ) : (
                progress.map((p, i) => (
                  <li key={`${p.phase}-${i}`} className="flex items-start gap-2 text-xs">
                    <span
                      className={
                        p.done
                          ? "mt-0.5 inline-block size-1.5 shrink-0 rounded-full bg-emerald-500"
                          : "mt-0.5 inline-block size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
                      }
                    />
                    <span className={p.done ? "text-muted-foreground" : "text-foreground"}>
                      {p.label}
                      {p.detail ? <span className="ml-1 text-muted-foreground">· {p.detail}</span> : null}
                    </span>
                  </li>
                ))
              )}
            </ol>
          </div>
        )}
      </ScrollShadow>
      {selectedSkill ? (
        <div className="flex flex-wrap gap-1.5 border-t border-border px-3 pt-2">
          <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-100">
            <Sparkles className="h-3 w-3 shrink-0" />
            <span className="truncate" title={selectedSkill.id}>{selectedSkill.id}</span>
            <button
              type="button"
              aria-label={`移除技能 ${selectedSkill.id}`}
              onClick={() => setSelectedSkill(null)}
              className="ml-0.5 rounded-full p-0.5 hover:bg-amber-100 dark:hover:bg-amber-900/60"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        </div>
      ) : null}
      {attachedFiles.length ? (
        <div className="flex flex-wrap gap-1.5 border-t border-border px-3 pt-2">
          {attachedFiles.map((name) => (
            <span
              key={name}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-200"
            >
              <Paperclip className="h-3 w-3 shrink-0" />
              <span className="truncate" title={name}>{name}</span>
              <button
                type="button"
                aria-label={`移除 ${name}`}
                onClick={() => setAttachedFiles((prev) => prev.filter((n) => n !== name))}
                className="ml-0.5 rounded-full p-0.5 hover:bg-sky-100 dark:hover:bg-sky-900/60"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <form
        className="flex items-center gap-2 border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <ComposerAddMenu
          side="up"
          onAttachFiles={addAttachedFiles}
          onAttachSkill={(skill) => setSelectedSkill(skill)}
          onFilesChanged={notifyFilesChanged}
          onNavigate={(href) => router.push(href)}
        />
        <Input
          aria-label="对话输入"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="描述分析课题、修订计划…"
          fullWidth
          variant="secondary"
          className="h-10 rounded-lg border border-input bg-background dark:bg-card"
        />
        <Button
          type="submit"
          variant="primary"
          aria-label="发送"
          className="h-10 w-10 shrink-0 bg-sky-600 px-0 text-white"
          isDisabled={loading}
        >
          <ArrowUp />
        </Button>
      </form>
    </section>
  );
}
