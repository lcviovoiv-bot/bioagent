"use client";

import { useWorkbenchProjectId } from "@/components/workbench/project-context";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import type { UploadedFile } from "@/lib/uploads/client";
import { COMPOSER_ATTACH_FILES, COMPOSER_UPLOAD_STATE, type ComposerAttachmentEvent, type ComposerUploadStateEvent } from "@/lib/uploads/composer-events";
import { authHeaders } from "@/lib/client-auth";
import { streamZhisheng, type A1StreamEvent, type ThinkingStep } from "@/lib/agent/stream-client";
import { normalizeA1Events } from "@/lib/agent/biomni/a1-event-groups";
import type { SessionDetailSource } from "@/lib/agent/biomni/trace-source";
import type { ClarificationState, ClarificationSubmission } from "@/lib/agent/clarification-contract";
import { ChatTopbar, type AnchorBox } from "@/components/workbench/biomni/shell";
import { useSessionShareStatus } from "@/components/workbench/biomni/SessionShareDialog";
import { relativeTime } from "@/components/workbench/biomni/BiomniShell";
import { BIOMNI_LAYOUT } from "@/components/workbench/biomni/layout-spec";
import {
  ChatTraceSteps,
  LAYOUT_PANELS,
  LayoutMenu,
  ModelPicker,
  ShareDialog,
  TraceDisplayProvider,
  type LayoutPanelKey,
  type ModelTier,
} from "@/components/workbench/biomni/overlays";
import { FilePreview } from "@/components/workbench/biomni/FilePreview";
import { ScienceReviewDialog } from "@/components/workbench/biomni/ScienceReviewDialog";
import { usePanelVisibility } from "@/lib/hooks/use-layout-prefs";
import { useI18n } from "@/lib/i18n";
import { detectAppId } from "@/components/workbench/biomni/atlas/app-meta";
import {
  MessageRow,
  capturedMessagesToChat,
  capturedResultsToResultFiles,
  capturedTodoItems,
  clarificationErrorMessage,
  type CapturedBiomniSession,
  type CapturedSessionAttachment,
  type ChatMessage,
  type MessageArtifact,
  type ResultFile,
} from "./ChatColumn";
import { apiFilesHref } from "@/lib/workbench/run-results";
import { isImageAttachmentName } from "@/lib/uploads/paste-image";
import { BiomniExecutorPanel, normalizeTraceMessage } from "./TaskTrace";
import { SwarmDock } from "@/components/swarm/swarm-dock";
import { useSwarmPolling } from "@/components/swarm/use-swarm-polling";
import { useClientRuntimeFlags } from "@/components/workbench/biomni/runtime-flags";
import { ProUpgradeDialog } from "@/components/workbench/biomni/pro-upgrade-dialog";
import type { UpgradeEntryPoint } from "@/components/billing/upgrade-entry";
import { planFenceOf, readSwarmList, shouldPollSwarm, pickSwarm } from "@/lib/agent/swarm/client";
import {
  refetchIntervalFor,
  TASK_CHANNEL_POLL_INTERVAL_MS,
  type SwarmSessionView,
} from "@/lib/agent/swarm/polling";
import {
  closeTab,
  openTab,
  readStoredTabs,
  writeStoredTabs,
  type TaskTab,
} from "@/lib/agent/swarm/task-tabs";
import {
  DockPanel,
  PANEL_EMPTY,
  TaskAppPanel,
  computeJobsFromPayload,
  displayProjectPath,
  projectFileHref,
  type ComputeJob,
  type PanelLoadState,
  type SwarmDockTelemetry,
} from "./TaskDock";
import { getCapturedSidebar } from "@/lib/biomni/captured-sessions";
import { TIPS, TaskComposer, modelProfileToTier, modelTierToProfile } from "./TaskComposer";
import { readStoredAutoMode } from "@/components/workbench/ComposerRunOptionsMenu";
import { QuotaBanner } from "./QuotaBanner";
import { NpsSurvey } from "./NpsSurvey";
import { ModelSwitchBanner } from "./ModelSwitchBanner";
import { toModelSwitchInfo } from "@/lib/agent/chat-message-view";
import {
  INITIAL_MODEL_SWITCH_STATE,
  modelSwitchNotice,
  modelSwitchReducer,
} from "@/lib/models/model-switch-notice";
import { DRAFT_CONVERSATION_ID, takeDraftTurn } from "./draft";

/** 草稿页把新建页的附件 / 技能 / 模型直接带进来，绕开尚未回填的 state。 */
type SendOverride = {
  attachmentIds?: string[];
  attachments?: Array<{ id?: string; name: string; previewUrl?: string; href?: string; relPath?: string }>;
  skills?: string[];
  modelTier?: ModelTier;
  autoMode?: boolean;
  agentSwarm?: boolean;
};

/** Composer tip text pinned for what-can capture replay (archive English). */
const WHAT_CAN_CAPTURED_COMPOSER_TIP =
  "Type @ in the chat to mention databases, files, tools, or skill";

/**
 * 侧栏会话列表的重载信号（`BiomniShell` 监听同名事件）。
 *
 * 侧栏平时只在 pathname 变化、窗口 focus、`bioagent:files-changed` 时重载任务
 * 列表：首轮建会话既不换侧栏路由也不触发 focus，新会话就一直不出现；`done`
 * 帧之前刷新还会因为草稿已被消费而让会话「消失」。所以服务端一旦确认落库，
 * 就用这个事件让侧栏立刻重拉一次。
 */
const SESSIONS_CHANGED_EVENT = "bioagent:sessions-changed";

/** 通知侧栏重载会话列表；SSR 阶段没有 window，直接跳过。 */
function notifySessionsChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SESSIONS_CHANGED_EVENT));
}

type SwarmChildTreePayload = {
  root?: SwarmSessionView | null;
  nodes?: SwarmSessionView[];
  active_child_count?: number;
  descendant_count?: number;
};

type SwarmChannelPayload = {
  tree_monitor?: boolean | object | null;
  monitors?: unknown[];
  events?: unknown[];
};

type SwarmWorkspacePayload = {
  path: string;
  entries: Array<{ key: string; name: string; kind: "file" | "dir"; size?: number }>;
};

async function swarmAuthedFetch(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    signal,
    headers: { Accept: "application/json", ...authHeaders() },
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  return (await response.json()) as unknown;
}

export function ChatView({
  conversationId,
  taskTitle,
  topbarSkill,
  capturedSession,
  biomniGate = false,
  sessionDetailSource = "trace",
  drawMolecule = false,
  showSubagentTrace = false,
  readOnly = false,
  showModelSelector,
  agentSwarmEnabled,
  enableKetcherPreviews,
  autoModeAvailable,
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
  sessionDetailSource?: SessionDetailSource;
  /** WP7-g: molecular drawing entry (from runtime capabilities). */
  drawMolecule?: boolean;
  /** WP7-d/B6-1: expand subagent rows into their own nested trace. */
  showSubagentTrace?: boolean;
  /**
   * 服务端判定「这个会话对我只读」（项目成员 / 工作区可见）。这里只负责把入口
   * 收起来：隐藏 composer，卡片不再可提交，并显示一条只读横幅。真正的拒绝
   * 在 `/api/chat`、`/api/conversations/[id]` 的服务端 403 —— 前端隐藏不算权限。
   */
  readOnly?: boolean;
  /** Tri-state from buildFeatures().showModelSelector; falls back to /api/flags when omitted. */
  showModelSelector?: boolean | null;
  /** Server-evaluated `agent-swarm` flag; falls back to /api/flags when omitted. */
  agentSwarmEnabled?: boolean;
  /** Build feature #21 `enableKetcherPreviews`; falls back to /api/flags when omitted. */
  enableKetcherPreviews?: boolean;
  /** Build feature `enableAutoMode`; falls back to /api/flags when omitted. */
  autoModeAvailable?: boolean;
}) {
  // Conversation-local drafts, requests and errors must not survive a switch.
  return (
    <TraceDisplayProvider showSubagentTrace={showSubagentTrace}>
      <ChatSession
        key={conversationId}
        conversationId={conversationId}
        taskTitle={taskTitle}
        topbarSkill={topbarSkill}
        capturedSession={capturedSession}
        biomniGate={biomniGate}
        sessionDetailSource={sessionDetailSource}
        drawMolecule={drawMolecule}
        readOnly={readOnly}
        showModelSelector={showModelSelector}
        agentSwarmEnabled={agentSwarmEnabled}
        enableKetcherPreviews={enableKetcherPreviews}
        autoModeAvailable={autoModeAvailable}
      />
    </TraceDisplayProvider>
  );
}

function ChatSession({
  conversationId,
  taskTitle,
  topbarSkill,
  capturedSession,
  biomniGate = false,
  sessionDetailSource = "trace",
  drawMolecule = false,
  readOnly = false,
  showModelSelector,
  agentSwarmEnabled,
  enableKetcherPreviews,
  autoModeAvailable,
}: {
  conversationId: string;
  taskTitle: string;
  topbarSkill?: string;
  capturedSession?: CapturedBiomniSession;
  biomniGate?: boolean;
  sessionDetailSource?: SessionDetailSource;
  /** WP7-g: molecular drawing entry (from runtime capabilities). */
  drawMolecule?: boolean;
  /** 共享只读：不渲染 composer，卡片按只读历史展示。 */
  readOnly?: boolean;
  showModelSelector?: boolean | null;
  agentSwarmEnabled?: boolean;
  enableKetcherPreviews?: boolean;
  autoModeAvailable?: boolean;
}) {
  const router = useRouter();
  const { t, locale } = useI18n();
  const runtimeFlags = useClientRuntimeFlags({
    ...(showModelSelector !== undefined ? { showModelSelector } : {}),
    ...(agentSwarmEnabled !== undefined ? { agentSwarm: agentSwarmEnabled } : {}),
    ...(enableKetcherPreviews !== undefined ? { enableKetcherPreviews } : {}),
    ...(autoModeAvailable !== undefined ? { enableAutoMode: autoModeAvailable } : {}),
  });
  const resolvedShowModelSelector =
    showModelSelector !== undefined ? showModelSelector : runtimeFlags.showModelSelector;
  const resolvedAgentSwarm =
    agentSwarmEnabled !== undefined ? agentSwarmEnabled : runtimeFlags.agentSwarm;
  const resolvedEnableKetcherPreviews =
    enableKetcherPreviews !== undefined ? enableKetcherPreviews : runtimeFlags.enableKetcherPreviews;
  const resolvedAutoModeAvailable =
    autoModeAvailable !== undefined ? autoModeAvailable : runtimeFlags.enableAutoMode;
  const captured = capturedSession;
  /** 草稿页：还没有 conversationId，首轮由本页发起并在 done 帧换 URL。 */
  const projectId = useWorkbenchProjectId();
  const isDraft = conversationId === DRAFT_CONVERSATION_ID;
  const capturedFiles = useMemo(() => (captured?.results?.files ? capturedResultsToResultFiles(captured.results.files) : []), [captured]);
  const [messages, setMessages] = useState<ChatMessage[]>(() => (captured ? capturedMessagesToChat(captured.messages) : []));
  /**
   * 模型切换提示是**会话级**状态，不挂在消息上（对齐 biomni 的 `modelSwitch`
   * reducer，见 `src/lib/models/model-switch-notice.ts`）。
   *
   * `hydratedSwitchMessageId` 记住"这个提示是从哪条消息还原的"：`loadMessages()`
   * 每一轮结束都会重拉权威 transcript，若每次都无条件投递 `received`，
   * 用户关掉提示后随便一次自动重拉就会把它弹回来 —— 站点只在事件到达时投递一次，
   * 这里用消息 id 去重来复现同一时序。
   */
  const [modelSwitchState, dispatchModelSwitch] = useReducer(modelSwitchReducer, INITIAL_MODEL_SWITCH_STATE);
  const hydratedSwitchMessageId = useRef<string | null>(null);
  const switchNotice = modelSwitchNotice(modelSwitchState);
  const [input, setInput] = useState("");
  const sendInFlight = useRef(false);
  const pendingUploads = useRef(new Set<string>());
  const [uploadBusy, setUploadBusy] = useState(false);
  const setUploadPending = useCallback((key: string, pending: boolean) => {
    if (pending) pendingUploads.current.add(key);
    else pendingUploads.current.delete(key);
    setUploadBusy(pendingUploads.current.size > 0);
  }, []);
  /**
   * Q1: 本消息关联的附件（输入框上传成功后记下项目文件 id）。发送时随请求带上，
   * 内核只加载这些文件；发送后清空，避免下一轮继续引用上一轮的附件。
   */
  const [pendingAttachments, setPendingAttachments] = useState<Array<{ id?: string; name: string; previewUrl?: string; href?: string; relPath?: string }>>([]);
  const [selectedSkill, setSelectedSkill] = useState<{ id: string; name: string } | null>(null);
  /**
   * 草稿页首轮带过来的技能 slug。草稿页没有 URL query，也没有会话记录可读，
   * 如果只靠 `topbarSkill` 顶部那只技能标签永远不出现（B-TOP-1）。
   * 换到真实会话 URL 后由 `?skill=` 接棒，这个 state 自然作废。
   */
  const [draftSkill, setDraftSkill] = useState<string | null>(null);
  /**
   * 会话记录里的技能（`Conversation.skill`，由会话详情接口带回来）。
   * 刷新、换标签页、从侧栏重新打开会话时 URL 上没有 `?skill=`，草稿 state 也
   * 早就不在了，这时候只能靠会话记住的那一个值（老会话没有就是 null）。
   */
  const [sessionSkill, setSessionSkill] = useState<string | null>(null);
  const lastAssistantMessageId = [...messages].reverse().find((message) => message.role === "assistant")?.id;
  const lastUserMessageId = [...messages].reverse().find((message) => message.role === "user")?.id;
  const [sending, setSending] = useState(false);
  /** Visible reasoning from the in-flight SSE turn, folded into the answer when done. */
  const [liveThinking, setLiveThinking] = useState<ThinkingStep[]>([]);
  /** Strict A1 events for the in-flight turn. */
  const [liveA1Events, setLiveA1Events] = useState<A1StreamEvent[]>([]);
  /** task-8: extra trace frames from the SSE (tool/plan/answer/citations/...). */
  const [liveTraceEvents, setLiveTraceEvents] = useState<unknown[]>([]);
  const streamRef = useRef<{ abort: () => void } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const { isShared, onSharedChange } = useSessionShareStatus(isDraft || readOnly ? null : conversationId);
  useEffect(() => {
    function fromProjectPopover(event: Event) {
      const change = (event as CustomEvent<{ conversationId?: string; shared?: boolean }>).detail;
      if (change?.conversationId === conversationId && typeof change.shared === "boolean") onSharedChange(change.shared);
    }
    window.addEventListener("bioagent:session-share-change", fromProjectPopover);
    return () => window.removeEventListener("bioagent:session-share-change", fromProjectPopover);
  }, [conversationId, onSharedChange]);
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
  /**
   * 会话是否已有可下载的执行轨迹。轨迹笔记本被 hidden-artifacts 从 files 里滤掉，
   * 所以由 /api/projects 在过滤前算好带下来（对应上游的 serverTree 判据）。
   */
  const [traceAvailable, setTraceAvailable] = useState(false);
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

  // 模型档位 + 布局面板显隐（对应顶栏「布局」与输入卡「Standard」）
  const [modelTier, setModelTier] = useState<ModelTier>("standard");
  const [autoMode, setAutoMode] = useState<boolean>(() => readStoredAutoMode());
  const [swarmEnabled, setSwarmEnabled] = useState(false);
  const [modelAnchor, setModelAnchor] = useState<AnchorBox | null>(null);
  /**
   * 该不该显示模型切换提示条。
   *
   * 站点在模型选择器打开时把这条提示置空（`modelSwitch: o$ && sq.has(o$) ? null : …`）：
   * 选择器自己就在展示当前模型，底下再压一条"已切换"是重复信息。
   * 本仓用 `modelAnchor`（选择器浮层锚点）表达同一个"选择器已打开"。
   */
  const showModelSwitch = !readOnly && !captured && switchNotice !== null && modelAnchor === null;
  const [layoutAnchor, setLayoutAnchor] = useState<AnchorBox | null>(null);
  const [upgradeDialog, setUpgradeDialog] = useState<{ open: boolean; entryPoint: UpgradeEntryPoint }>({
    open: false,
    entryPoint: "daily_quota",
  });
  const openUpgradeDialog = useCallback((entryPoint: UpgradeEntryPoint) => {
    setUpgradeDialog({ open: true, entryPoint });
  }, []);

  // Swarm polling (child-tree / task-channel / swarm-workspace) gated by `agent-swarm` feature flag.
  const swarmPollEnabled = resolvedAgentSwarm && !captured && !isDraft && Boolean(conversationId);
  const [childTreeInterval, setChildTreeInterval] = useState<number | false>(false);
  const [channelInterval, setChannelInterval] = useState<number | false>(false);

  const childTreePoll = useSwarmPolling<SwarmChildTreePayload>({
    url: swarmPollEnabled ? `/api/agent/${encodeURIComponent(conversationId)}/child-tree` : null,
    interval: childTreeInterval,
    enabled: swarmPollEnabled,
    fetcher: swarmAuthedFetch,
    parse: (raw) => {
      if (!raw || typeof raw !== "object") return null;
      const body = raw as { tree?: SwarmChildTreePayload } & SwarmChildTreePayload;
      const tree = body.tree && typeof body.tree === "object" ? body.tree : body;
      return {
        root: tree.root ?? null,
        nodes: Array.isArray(tree.nodes) ? tree.nodes : [],
        active_child_count: typeof tree.active_child_count === "number" ? tree.active_child_count : 0,
        descendant_count: typeof tree.descendant_count === "number" ? tree.descendant_count : 0,
      };
    },
  });

  const taskChannelPoll = useSwarmPolling<SwarmChannelPayload>({
    url: swarmPollEnabled ? `/api/agent/${encodeURIComponent(conversationId)}/task-channel` : null,
    interval: channelInterval,
    enabled: swarmPollEnabled,
    fetcher: swarmAuthedFetch,
    parse: (raw) => {
      if (!raw || typeof raw !== "object") return null;
      const body = raw as SwarmChannelPayload;
      return {
        tree_monitor: body.tree_monitor ?? null,
        monitors: Array.isArray(body.monitors) ? body.monitors : [],
        events: Array.isArray(body.events) ? body.events : [],
      };
    },
  });

  const swarmWorkspacePoll = useSwarmPolling<SwarmWorkspacePayload>({
    url: swarmPollEnabled ? `/api/agent/${encodeURIComponent(conversationId)}/swarm-workspace?path=` : null,
    interval: childTreeInterval !== false || channelInterval !== false ? TASK_CHANNEL_POLL_INTERVAL_MS : false,
    enabled: swarmPollEnabled,
    fetcher: swarmAuthedFetch,
    parse: (raw) => {
      if (!raw || typeof raw !== "object") return null;
      const body = raw as Partial<SwarmWorkspacePayload>;
      if (!Array.isArray(body.entries)) return null;
      return {
        path: typeof body.path === "string" ? body.path : "",
        entries: body.entries.filter(
          (entry): entry is SwarmWorkspacePayload["entries"][number] =>
            Boolean(entry) && typeof entry.key === "string" && typeof entry.name === "string",
        ),
      };
    },
  });

  useEffect(() => {
    setChildTreeInterval(
      childTreePoll.data ? refetchIntervalFor("child-tree", childTreePoll.data) : false,
    );
  }, [childTreePoll.data]);

  useEffect(() => {
    setChannelInterval(
      taskChannelPoll.data ? refetchIntervalFor("task-channel", taskChannelPoll.data) : false,
    );
  }, [taskChannelPoll.data]);

  const [swarmTabs, setSwarmTabs] = useState<TaskTab[]>(() =>
    !captured && conversationId ? readStoredTabs(conversationId) : [],
  );
  const [activeSwarmTabId, setActiveSwarmTabId] = useState<string | null>(null);

  const openSwarmWorkspaceFile = useCallback(
    async (entry: { key: string; name: string }) => {
      if (!conversationId) return;
      let signedUrl: string | undefined;
      try {
        const res = await fetch(
          `/api/agent/${encodeURIComponent(conversationId)}/swarm-workspace/url?key=${encodeURIComponent(entry.key)}&inline=true`,
          { headers: authHeaders() },
        );
        if (res.ok) {
          const payload = (await res.json()) as { url?: unknown };
          if (typeof payload?.url === "string") signedUrl = payload.url;
        }
      } catch {
        /* keep tab openable even if signed url fetch fails */
      }
      setSwarmTabs((prev) => {
        const result = openTab(prev, {
          type: "swarm-file",
          contentProps: { swarmFile: { key: entry.key, name: entry.name, url: signedUrl } },
        });
        if (!result.ok) return prev;
        writeStoredTabs(conversationId, result.tabs);
        setActiveSwarmTabId(result.tab.id);
        return result.tabs;
      });
    },
    [conversationId],
  );

  const closeSwarmWorkspaceTab = useCallback(
    (tabId: string) => {
      setSwarmTabs((prev) => {
        const next = closeTab(prev, tabId);
        writeStoredTabs(conversationId, next);
        return next;
      });
      setActiveSwarmTabId((current) => (current === tabId ? null : current));
    },
    [conversationId],
  );

  const swarmTelemetry = useMemo<SwarmDockTelemetry>(
    () => ({
      descendantCount: childTreePoll.data?.descendant_count ?? 0,
      activeChildCount: childTreePoll.data?.active_child_count ?? 0,
      channelEventsCount: taskChannelPoll.data?.events?.length ?? 0,
      workspaceEntries: swarmWorkspacePoll.data?.entries ?? [],
      swarmFileTabs: swarmTabs.filter((tab) => tab.type === "swarm-file"),
      activeSwarmTabId,
      onSelectSwarmTab: setActiveSwarmTabId,
      onOpenSwarmFile: (entry) => void openSwarmWorkspaceFile(entry),
      onCloseSwarmTab: closeSwarmWorkspaceTab,
    }),
    [
      activeSwarmTabId,
      childTreePoll.data?.active_child_count,
      childTreePoll.data?.descendant_count,
      closeSwarmWorkspaceTab,
      openSwarmWorkspaceFile,
      swarmTabs,
      swarmWorkspacePoll.data?.entries,
      taskChannelPoll.data?.events?.length,
    ],
  );
  // 默认四个分区全开（与 Biomni 的右侧面板默认一致）：用户不需要先去找「布局」才能看到计算与笔记。
  // 用户改过显隐后写回 localStorage —— 刷新不再复位（`notes-layout-persist`）。
  const {
    visible: panels,
    toggle: togglePanel,
    setVisible: setPanelVisible,
    reset: resetPanels,
  } = usePanelVisibility();
  /**
   * 回放/抓取会话（`captured`）永远不挂集群：那份 fixture 里没有 swarm 数据，而上游
   * 也没有这一栏 —— 让用户自己的布局偏好漏进回放，等于把 parity 截图的像素改掉。
   * 分享链接（`readOnly`）照常显示：那里可能有真的跑过的 swarm，组件自己按只读渲染。
   */
  const openPanels = LAYOUT_PANELS.filter(
    (p) => panels[p.key] && !(p.key === "swarm" && captured),
  );
  /**
   * 执行器分栏默认关闭（Biomni Lab 单列布局）。只有点开某条回答的计划/轨迹卡
   * 才会为那一轮打开右栏；再点一次或点关闭按钮回到单列。
   */
  const [executorTurnId, setExecutorTurnId] = useState<string | null>(null);
  /**
   * Swarm 是右栏的第五块分区（`LayoutPanelKey = "swarm"`），默认关闭：它只在这个线程
   * 真的开过 swarm、或者用户主动点了「按此计划开跑」之后才有内容，老任务与回放的
   * 布局像素因此不变。打开有两条路 —— 点消息里计划卡的「按此计划开跑」，或这个线程
   * 已经有活的 swarm（刷新页面后回到跑到一半的运行，否则那份结果在界面上就消失了）。
   * 两处都只做一件事：把布局偏好里的这块打开。
   */
  const openSwarmPanel = useCallback(() => setPanelVisible("swarm", true), [setPanelVisible]);

  /** 消息里最后一条 ```swarm 计划（助手消息）：侧栏「开跑」按钮的数据源。 */
  const swarmPlanSource = useMemo(() => planFenceOf(messages), [messages]);
  /**
   * 建计划的目标：优先任务标题，其次最后一条用户消息。计划本身没有 goal 字段，
   * 服务端也不从计划里猜，所以必须由这里给一个真实目标。
   */
  const swarmGoal = useMemo(() => {
    const fromTitle = (title ?? "").trim();
    if (fromTitle) return fromTitle;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const message = messages[i];
      if (message?.role === "user" && message.content.trim()) return message.content.trim().slice(0, 4000);
    }
    return "";
  }, [title, messages]);

  /**
   * 线程里已经有活的 swarm 就自动展开侧栏：用户刷新后回不到跑到一半的运行，
   * 等于那份已付费的结果在界面上消失。只读（分享/回放）不自动开，避免改变既有布局。
   */
  useEffect(() => {
    if (captured || readOnly || isDraft || !conversationId) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/swarm`, {
          headers: authHeaders(),
          cache: "no-store",
        });
        if (!response.ok) return;
        const body = readSwarmList(await response.json().catch(() => null));
        if (cancelled || !body) return;
        if (shouldPollSwarm(pickSwarm(body.swarms))) openSwarmPanel();
      } catch {
        // 读不到就不展开：侧栏不是主路径，不因为一次探测失败打扰用户。
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [captured, readOnly, isDraft, conversationId, openSwarmPanel]);
  const executorMessage = useMemo(
    () => (executorTurnId ? messages.find((m) => m.id === executorTurnId) ?? null : null),
    [messages, executorTurnId],
  );
  const toggleExecutor = useCallback((messageId: string) => {
    setExecutorTurnId((current) => (current === messageId ? null : messageId));
  }, []);
  const [forkingMessageId, setForkingMessageId] = useState<string | null>(null);
  const forkFrom = useCallback(
    async (messageId: string) => {
      if (!conversationId || forkingMessageId) return;
      setForkingMessageId(messageId);
      try {
        const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/fork`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ messageId }),
        });
        const body = (await res.json().catch(() => ({}))) as { id?: string };
        if (res.ok && body.id) {
          router.push(`/workbench/t/${encodeURIComponent(body.id)}`);
          return;
        }
      } finally {
        setForkingMessageId(null);
      }
    },
    [conversationId, forkingMessageId, router],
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
    // 草稿页还没有会话可拉：首屏由 draft 引导 effect 直接插入用户消息。
    if (id === DRAFT_CONVERSATION_ID) {
      setMessagesLoad({ status: "ready", error: null });
      return Promise.resolve();
    }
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
        const persistedSkill =
          data.conversation && typeof data.conversation.skill === "string" && data.conversation.skill
            ? data.conversation.skill
            : null;
        setSessionSkill(persistedSkill);
        setMessages(
          (data.messages || []).map((m: { id: string; role: string; content: string; cards?: unknown; clarificationState?: ClarificationState; thinking?: unknown; a1Events?: unknown; traceEvents?: unknown; artifacts?: unknown; attachments?: unknown; aiDisclosure?: unknown }) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            cards: Array.isArray(m.cards) ? m.cards : undefined,
            artifacts: Array.isArray(m.artifacts) ? (m.artifacts as MessageArtifact[]) : undefined,
            attachments: Array.isArray(m.attachments) ? (m.attachments as CapturedSessionAttachment[]) : undefined,
            clarificationState: m.clarificationState,
            thinking: Array.isArray(m.thinking) ? (m.thinking as ThinkingStep[]) : undefined,
            a1Events: normalizeA1Events(m.a1Events),
            // task-8: unified trace (always an array for new rows; old rows omit it)
            traceEvents: Array.isArray(m.traceEvents) ? m.traceEvents : undefined,
            aiDisclosure: typeof m.aiDisclosure === "string" ? m.aiDisclosure : undefined,
          })),
        );
        // 会话重读：用**最后一条助手消息**上的降级事实还原提示条。
        // 只看最后一条，而不是"最后一条带降级事实的"——否则一次降级之后，
        // 之后每一轮正常回答都会把那条旧提示重新翻出来。
        const rows = Array.isArray(data.messages)
          ? (data.messages as Array<{ id?: unknown; role?: unknown; modelSwitch?: unknown }>)
          : [];
        const lastAssistant = [...rows].reverse().find((row) => row.role === "assistant");
        const restored = toModelSwitchInfo(lastAssistant?.modelSwitch);
        const restoredFromId = typeof lastAssistant?.id === "string" ? lastAssistant.id : null;
        if (restored && restoredFromId && restoredFromId !== hydratedSwitchMessageId.current) {
          hydratedSwitchMessageId.current = restoredFromId;
          dispatchModelSwitch({ type: "received", modelSwitch: restored });
        }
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
    // 换任务 = 换一条会话级状态：上一个任务的降级提示不该跟过来。
    hydratedSwitchMessageId.current = null;
    dispatchModelSwitch({ type: "reset" });
    const timer = captured || conversationId === DRAFT_CONVERSATION_ID ? null : window.setTimeout(() => void loadMessages(conversationId), 0);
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
      const params = new URLSearchParams();
      if (conversationId) params.set("conversationId", conversationId);
      if (projectId) params.set("projectId", projectId);
      request = fetch("/api/projects?" + params, { headers: authHeaders() });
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
        setTraceAvailable(data?.traceAvailable === true);
        const projectUserId = String(data?.project?.userId || "");
        setProjectFiles(
          (data.files || []).map(
            (f: { id?: string; name: string; relPath?: string; createdAt?: string; size?: number }) => {
              const sourcePath = f.relPath || f.name;
              return {
                id: f.id ?? "",
                name: f.name,
                relPath: displayProjectPath(sourcePath, conversationId),
                // 展示路径只用于渲染；打包 ZIP 需要 store 里的完整路径。
                archivePath: sourcePath,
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
  }, [projectId, captured, conversationId]);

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

  /**
   * 上传成功后的刷新：右栏结果区按会话过滤，左侧云盘是另一份数据（全项目），
   * 只听 `bioagent:files-changed` 事件。少了这一步，从任务页输入框传的文件
   * 只有右侧看得到，左下角的云盘要等换页才出现。
   */
  const notifyFilesChanged = useCallback(() => {
    void loadFiles();
    window.dispatchEvent(new Event("bioagent:files-changed"));
  }, [loadFiles]);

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

  /** Q1: remembers uploads made in the composer so the next send carries their IDs. */
  const handleFilesUploaded = useCallback((files: UploadedFile[]) => {
    setPendingAttachments((prev) => [...new Map([
      ...prev,
      ...files.filter((file) => typeof file.id === "string" && file.id.length > 0).map((file) => {
        const name = file.storedName || file.name;
        const matched = projectFiles.find((entry) => entry.id === file.id || entry.name === name);
        // Pasted images live under …/in/… and never appear in conversation-scoped
        // results — prefer the upload response relPath so chips/preview work live.
        const relPath = file.relPath || matched?.relPath;
        const href =
          matched?.href
          || (relPath ? apiFilesHref(userId, relPath) : undefined)
          || file.previewUrl;
        return {
          id: file.id,
          name,
          href,
          previewUrl: file.previewUrl,
          relPath,
        };
      }),
    ].map((file) => [file.id || file.name, file])).values()]);
  }, [projectFiles, userId]);

  const previewAttachment = useCallback((attachment: CapturedSessionAttachment & { relPath?: string }) => {
    const matched = projectFiles.find((file) => file.id === attachment.id || file.name === attachment.name);
    const relPath = attachment.relPath || matched?.relPath || (attachment.href ? undefined : attachment.name);
    const href =
      attachment.href
      || matched?.href
      || (matched ? apiFilesHref(userId, matched.relPath || matched.name) : undefined)
      || (attachment.relPath ? apiFilesHref(userId, attachment.relPath) : undefined);
    if (!matched && !href) return;
    setPreviewFile({
      id: attachment.id || matched?.id || attachment.name,
      name: attachment.name,
      relPath: relPath || matched?.relPath || attachment.name,
      time: matched?.time || "",
      href,
    });
  }, [projectFiles, userId]);

  useEffect(() => {
    const attach = (event: Event) => {
      const detail = (event as ComposerAttachmentEvent).detail;
      if (detail?.conversationId === conversationId && Array.isArray(detail.files)) handleFilesUploaded(detail.files);
    };
    window.addEventListener(COMPOSER_ATTACH_FILES, attach);
    const uploadState = (event: Event) => {
      const detail = (event as ComposerUploadStateEvent).detail;
      if (detail?.conversationId === conversationId) setUploadPending(detail.uploadId, detail.pending);
    };
    window.addEventListener(COMPOSER_UPLOAD_STATE, uploadState);
    return () => {
      window.removeEventListener(COMPOSER_ATTACH_FILES, attach);
      window.removeEventListener(COMPOSER_UPLOAD_STATE, uploadState);
    };
  }, [conversationId, handleFilesUploaded, setUploadPending]);

  const send = useCallback((text: string, override?: SendOverride) => {
    const trimmed = text.trim();
    if (sending || sendInFlight.current || pendingUploads.current.size > 0) return;
    // Q1: the uploads made for this composer turn ride along with the message.
    const attachmentIds = override?.attachmentIds ?? pendingAttachments
      .map((attachment) => attachment.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    if (!trimmed && !attachmentIds.length) return;
    const query = trimmed || (isImageAttachmentName(pendingAttachments[0]?.name || "")
      ? "请查看附件中的图片。"
      : "请查看附件。");
    sendInFlight.current = true;
    const target = conversationId;
    const optimisticAttachments: CapturedSessionAttachment[] = (override?.attachments ?? pendingAttachments).map((attachment) => {
      const matched = projectFiles.find((file) => file.id === attachment.id || file.name === attachment.name);
      const relPath = attachment.relPath || matched?.relPath;
      return {
        id: attachment.id,
        name: attachment.name,
        href:
          attachment.href
          || matched?.href
          || (relPath ? apiFilesHref(userId, relPath) : undefined)
          || (matched ? apiFilesHref(userId, matched.relPath || matched.name) : undefined),
      };
    });
    setInput("");
    setPendingAttachments([]);
    setSelectedSkill(null);
    setSending(true);
    // 新一轮开始：turn 档的降级提示到此为止（session 档保留，它本来就是跨轮的）。
    dispatchModelSwitch({ type: "runStarted" });
    setElapsed(0);
    setLiveThinking([]);
    setLiveA1Events([]);
    setLiveTraceEvents([]);
    setMessages((prev) => [
      ...prev,
      {
        id: `local-${Date.now()}`,
        role: "user",
        content: query,
        ...(optimisticAttachments.length ? { attachments: optimisticAttachments } : {}),
      },
    ]);

    let settled = false;
    /**
     * 侧栏重载信号：同一轮只发一次，且**绝不允许它的失败把这一轮的收尾拖下水**。
     *
     * 为什么 catch 而不是把通知挪到 `loadMessages()` 之后：挪顺序会改变可观测时序
     * （「侧栏先刷新、正文后到」），属于行为变更，风险大于收益 —— 侧栏本来就该在
     * 正文回来之前先出现这一行。
     *
     * 为什么必须 catch：`notifySessionsChanged()` 实体就是
     * `window.dispatchEvent(new Event("bioagent:sessions-changed"))`，只要构造器与
     * `window` 跨 realm（jsdom 测试里 `Event` 来自 Node 全局、`window` 来自 jsdom 就会）
     * 就会**同步抛出** `TypeError: parameter 1 is not of type 'Event'`。这个 throw 的
     * 位置很致命：
     *   - 在 `finish()` 里：它排在 `Promise.all([loadMessages…])` 之前，抛了就既不会
     *     重拉权威 transcript，也不会执行 `resetSending()` —— `sending` 永久为 true，
     *     composer 卡在「分析中…」，用户再也发不出下一轮；
     *   - 在 `onDone` 里：抛了会直接中断 `onDone`，`finish()` 压根不被调用，同样卡死。
     * 通知侧栏只是「让列表尽快看到新会话」的锦上添花，失败时由下一次 focus / 换页
     * 兜底；拿它的失败去换一轮对话的收尾，是让次要功能给主要功能陪葬。
     * 守卫放在这个「只发一次」的包装里而不是某个调用点，是为了同时护住上面两条路径。
     */
    let sessionsNotified = false;
    const notifySessionsChangedOnce = () => {
      if (sessionsNotified) return;
      sessionsNotified = true;
      try {
        notifySessionsChanged();
      } catch {
        /* 通知侧栏失败不能连累权威 transcript 与 resetSending */
      }
    };
    const finish = (error?: string) => {
      if (settled) return;
      settled = true;
      streamRef.current = null;
      if (conversationRef.current !== target) return;
      // 本轮可能已经在服务端落了会话（草稿首轮）或改动了会话的 updatedAt：
      // 侧栏只靠 pathname/focus 刷新，所以成功、失败、取消都补一次通知。
      // 草稿页在 `done` 帧之前结束是拿不到 conversationId 的 —— 不伪造 id，
      // 只留一条日志，由侧栏下一次 focus/换页兜底。
      if (isDraft) {
        console.warn(
          "[sessions] draft turn settled without a conversationId; sidebar refresh skipped",
          error ?? "aborted_or_incomplete",
        );
      } else {
        notifySessionsChangedOnce();
      }
      const resetSending = () => {
        sendInFlight.current = false;
        setSending(false);
        setLiveThinking([]);
        setLiveA1Events([]);
        setLiveTraceEvents([]);
      };
      if (error) {
        setMessages((prev) => [
          ...prev,
          { id: `local-e-${Date.now()}`, role: "assistant", content: error },
        ]);
        resetSending();
        return;
      }
      // The reply/cards/thinking are already durable; reload the authoritative
      // transcript so a refresh and the live view agree.
      void Promise.all([loadMessages(target), loadFiles(), loadCompute()]).finally(() => {
        if (conversationRef.current !== target) return;
        resetSending();
      });
    };

    // 草稿页没有 conversationId：交给服务端建会话，done 帧回传 id。
    const skillsForTurn = override?.skills ?? (selectedSkill ? [selectedSkill.id] : []);
    // 草稿页没有会话记录，先把本轮技能记在本地，顶栏标签才能立刻显示。
    if (isDraft && skillsForTurn.length) setDraftSkill(skillsForTurn[0]);
    const effectiveAutoMode = override?.autoMode ?? (resolvedAutoModeAvailable && autoMode);
    const effectiveSwarm = override?.agentSwarm ?? (resolvedAgentSwarm && swarmEnabled);
    streamRef.current = streamZhisheng(
      {
        query,
        ...(isDraft ? { projectId } : { conversationId: target }),
        modelTier: override?.modelTier ?? modelTier,
        ...(attachmentIds.length ? { attachmentIds } : {}),
        ...(skillsForTurn.length ? { skills: skillsForTurn } : {}),
        ...(effectiveAutoMode ? { autoMode: true, auto_mode: true } : {}),
        ...(effectiveSwarm ? { agentSwarm: true, agent_swarm: true } : {}),
      },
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
        onDone: (payload?: { conversationId?: string; mode?: string }) => {
          // 草稿页拿到真实 id 就换 URL；新挂载的 ChatView 会重新拉一次落库后的 transcript。
          const next = payload?.conversationId;
          // 服务端已经确认落库：先让侧栏重载一次，新会话不必等窗口 focus 或
          // 换页才出现在列表里（首轮建会话最容易命中这个问题）。
          if (typeof next === "string" && next) notifySessionsChangedOnce();
          if (isDraft && typeof next === "string" && next) {
            // 技能 slug 随 URL 一起搬过去：任务页只认 `?skill=`，不带就会在换 URL
            // 的瞬间把顶栏标签丢掉（刷新/直接打开链接同理）。
            const carriedSkill = skillsForTurn[0];
            router.replace(
              `/workbench/t/${encodeURIComponent(next)}${carriedSkill ? `?skill=${encodeURIComponent(carriedSkill)}` : ""}`,
            );
            return;
          }
          finish();
        },
        onError: (e: { message: string }) => finish(e.message || t("chat.error")),
        onAbort: () => finish(),
      } as unknown as Parameters<typeof streamZhisheng>[1],
    );
  }, [autoMode, conversationId, projectId, isDraft, loadCompute, loadFiles, loadMessages, modelTier, pendingAttachments, projectFiles, resolvedAgentSwarm, resolvedAutoModeAvailable, router, selectedSkill, sending, swarmEnabled, t, userId]);

  /**
   * 草稿页的首轮：新建页把这一轮放进 sessionStorage 后跳过来，这里取出并立刻发送。
   * 读后即删（一次消费），刷新页面不会偷偷重跑；发送失败时消息留在列表里可原地重试。
   */
  const draftStarted = useRef(false);
  useEffect(() => {
    if (!isDraft || captured || draftStarted.current) return;
    draftStarted.current = true;
    const turn = takeDraftTurn();
    if (!turn) return;
    send(turn.query, {
      attachmentIds: turn.attachments.map((attachment) => attachment.id),
      attachments: turn.attachments,
      ...(turn.skills ? { skills: turn.skills } : {}),
      ...(turn.modelTier ? { modelTier: turn.modelTier } : {}),
      ...(typeof turn.autoMode === "boolean" ? { autoMode: turn.autoMode } : {}),
      ...(turn.agentSwarm === true ? { agentSwarm: true } : {}),
    });
  }, [captured, isDraft, send]);

  /** Message chrome Retry: resend the latest user turn (minimal regenerate path). */
  const retryLastUser = useCallback(() => {
    const lastUser = [...messages].reverse().find((message) => message.role === "user");
    const query = lastUser?.content?.trim();
    if (!query || sending) return;
    send(query);
  }, [messages, send, sending]);

  /**
   * 提交澄清回答（真实 JSON 入口 POST /api/chat，`clarification` 专用路径）。
   * - 未收到 200 前绝不把卡标成已提交；成功后重载消息，让服务端派生的
   *   `clarificationState` 作为唯一权威状态。
   * - 序号守卫：切会话或更新的提交会失效旧的 in-flight 请求，旧响应不回填。
   * - 失败保留同一 submissionId，重试走服务端幂等（replay/conflict 语义）。
   */
  const submitClarification = useCallback(
    async (submission: ClarificationSubmission) => {
      const id = conversationRef.current;
      const seq = clarificationSeq.current + 1;
      clarificationSeq.current = seq;
      setClarificationSubmitting(true);
      setClarificationError(null);
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ conversationId: id, clarification: submission, modelTier }),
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
    [loadMessages, modelTier],
  );

  const runtimeLabel = useMemo(() => {
    if (!sending) return "0s";
    const m = Math.floor(elapsed / 60);
    const s = elapsed % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  }, [elapsed, sending]);
  /** Captured sessions carry their own chip + runtime readout (6m 44s). */
  /**
   * 顶栏技能标签的兜底链（从左到右）：
   *   捕获会话自带 → URL 的 `?skill=` → 会话记录里的 skill → 草稿页本轮的记忆。
   * 前三项都能在刷新/换标签页后重新算出来，最后一项只覆盖「草稿页还没换 URL」
   * 的那几秒。
   */
  const displaySkill = captured?.skill ?? topbarSkill ?? sessionSkill ?? draftSkill ?? undefined;
  const displayRuntime = captured?.runtimeLabel ?? runtimeLabel;
  const todoItems = useMemo(
    () => capturedTodoItems(captured, messages, [...liveA1Events, ...liveTraceEvents]),
    [captured, liveA1Events, liveTraceEvents, messages],
  );

  return (
    <>
      {/* Archive breadcrumb stays English Quick Tasks even when sidebar title is 快速任务. */}
      <ChatTopbar
        projectName={t("sidebar.quickTask")}
        taskTitle={title || t("chat.task")}
        skill={displaySkill}
        runtimeLabel={displayRuntime}
        onShare={readOnly ? undefined : () => setShareOpen(true)}
        isShared={isShared}
        onLayout={setLayoutAnchor}
      />

      <div className="relative flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col" style={{ minWidth: BIOMNI_LAYOUT.taskChatMinPx }}>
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
              className="flex-1 overflow-y-scroll min-h-0 [&::-webkit-scrollbar]:w-4 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-gray-300 dark:[&::-webkit-scrollbar-thumb]:bg-gray-600 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:hover:bg-gray-400 dark:[&::-webkit-scrollbar-thumb]:hover:bg-gray-500"
              style={{ scrollbarGutter: "stable" }}
            >
            <div className="p-4 pt-6 space-y-4 px-8">
              <div
                data-history-page-boundary={
                  captured ? `history-page-${captured.conversationId}-0` : "history-page-live-0"
                }
                className="h-0 !mt-0"
                aria-hidden="true"
              />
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
                    clarificationReadOnly={readOnly}
                    onClarificationSubmit={(submission) => void submitClarification(submission)}
                    executorOpen={executorTurnId === m.id}
                    sessionDetailSource={sessionDetailSource}
                    onToggleExecutor={toggleExecutor}
                    onFork={readOnly ? undefined : forkFrom}
                    forkingMessageId={forkingMessageId}
                    onReview={setReviewMessageId}
                    onRetry={
                      !readOnly && m.role === "user" && m.id === lastUserMessageId && !sending
                        ? retryLastUser
                        : undefined
                    }
                    isLastAssistant={m.id === lastAssistantMessageId}
                    onFollowUp={readOnly ? undefined : (question) => setInput(question)}
                    onPreviewAttachment={previewAttachment}
                    onStartSwarm={captured || readOnly ? undefined : openSwarmPanel}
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
                      <ChatTraceSteps
                        defaultOpen
                        events={normalizeTraceMessage({
                          id: "live",
                          role: "assistant",
                          content: "",
                          a1Events: liveA1Events as unknown as A1StreamEvent[],
                          traceEvents: liveTraceEvents.length ? liveTraceEvents : undefined,
                          thinking: liveThinking,
                        }, sessionDetailSource)}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
            </div>

            <div className="pointer-events-none relative" aria-hidden="true">
              <div
                className="absolute inset-x-0 -top-16 h-16"
                style={{ background: "linear-gradient(to bottom, transparent, var(--background))" }}
              />
            </div>
            {!readOnly && !capturedSession && !sending && lastAssistantMessageId && !showModelSwitch ? <NpsSurvey conversationId={conversationId} /> : null}
            {readOnly ? (
              <div
                data-testid="shared-task-readonly"
                className="mx-8 mb-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
              >
                {t("chat.sharedReadOnly")}
              </div>
            ) : (
              <div className="pb-0.5">
                {/* 站点把这几条提示放在同一个"单槽"里，按优先级只出一条：
                 * replacement > pending-injections > model-switch > background-status
                 * > low-balance > product-nps > rotating-tip。本仓只有后三档中的
                 * 两档（low-balance / product-nps），所以 model-switch 压过它们。 */}
                {showModelSwitch ? (
                  <ModelSwitchBanner
                    className="mx-8"
                    modelSwitch={switchNotice as NonNullable<typeof switchNotice>}
                    onDismiss={() => dispatchModelSwitch({ type: "noticeDismissed" })}
                  />
                ) : (
                  <QuotaBanner
                    locale={locale}
                    className="mx-8 mb-2"
                    onUpgrade={openUpgradeDialog}
                  />
                )}
                <TaskComposer
                  value={input}
                  onChange={setInput}
                  onSend={send}
                  onStop={() => streamRef.current?.abort()}
                  sending={sending}
                  disabled={!sending && !input.trim() && pendingAttachments.length === 0}
                  modelTier={modelTier}
                  modelProfile={modelTierToProfile(modelTier)}
                  onModelProfileChange={(profile) => {
                    setModelTier(modelProfileToTier(profile));
                    // 用户自己换模型 → 不该再提示"被换过"（站点把 clearModelSwitch
                    // 挂在同一个回调上：`onModelProfileSwitched: clearModelSwitch`）。
                    dispatchModelSwitch({ type: "cleared" });
                  }}
                  showModelSelector={resolvedShowModelSelector}
                  onModelChange={setModelAnchor}
                  tipIndex={tipIndex}
                  tipOverride={captured ? WHAT_CAN_CAPTURED_COMPOSER_TIP : undefined}
                  onFilesChanged={notifyFilesChanged}
                  onFilesUploaded={handleFilesUploaded}
                  uploading={uploadBusy}
                  onUploadingChange={(pending) => setUploadPending("composer", pending)}
                  onNavigate={(href) => router.push(href)}
                  onAttachSkill={setSelectedSkill}
                  attachments={pendingAttachments}
                  onRemoveAttachment={(index) => setPendingAttachments((files) => files.filter((_, i) => i !== index))}
                  selectedSkill={selectedSkill}
                  onRemoveSkill={() => setSelectedSkill(null)}
                  drawMolecule={drawMolecule}
                  swarmTask={swarmTelemetry.descendantCount > 0}
                  agentSwarmEnabled={resolvedAgentSwarm}
                  swarmEnabled={swarmEnabled}
                  onSwarmChange={setSwarmEnabled}
                  autoMode={autoMode}
                  onAutoModeChange={setAutoMode}
                  autoModeAvailable={resolvedAutoModeAvailable}
                  onRequestUpgrade={openUpgradeDialog}
                />
              </div>
            )}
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
              enableKetcherPreviews={resolvedEnableKetcherPreviews}
              viewOnly={readOnly}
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
          <TaskAppPanel appId={detectedApp} onClose={() => setAppPanelClosed(true)} />
        ) : null}

        {(!detectedApp || appPanelClosed) && openPanels.length > 0 && (
          <div
            className="hidden shrink-0 flex-col overflow-y-auto border-l border-border bg-background lg:flex"
            style={{ width: BIOMNI_LAYOUT.taskDockWidth, minWidth: BIOMNI_LAYOUT.taskDockMinPx }}
          >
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
                defaultCollapsed={(
                  (captured?.collapsed ?? BIOMNI_LAYOUT.dockDefaultCollapsed) as readonly LayoutPanelKey[]
                ).includes(p.key)}
                equalSplit={(BIOMNI_LAYOUT.dockEqualSplit as readonly LayoutPanelKey[]).includes(p.key)}
                resultsState={filesLoad}
                computeState={computeLoad}
                jobs={computeJobs}
                traceAvailable={traceAvailable}
                readOnly={readOnly}
                onRetryTodo={() => void loadMessages(conversationId)}
                onRetryResults={() => void loadFiles()}
                onRetryCompute={() => void loadCompute()}
                onDeleteFile={(f) => void deleteFile(f)}
                onPreviewFile={setPreviewFile}
                onRefresh={loadFiles}
                onClose={() => setPanelVisible(p.key, false)}
                swarmContent={
                  p.key === "swarm" ? (
                    <SwarmDock
                      conversationId={conversationId}
                      planSource={swarmPlanSource}
                      goal={swarmGoal}
                      readOnly={readOnly || Boolean(captured)}
                      variant="panel"
                    />
                  ) : undefined
                }
                swarmTelemetry={p.key === "swarm" ? swarmTelemetry : undefined}
              />
            ))}
          </div>
        )}
      </div>

      {upgradeDialog.open ? (
        <ProUpgradeDialog
          open={upgradeDialog.open}
          onOpenChange={(open) => setUpgradeDialog((prev) => ({ ...prev, open }))}
          entryPoint={upgradeDialog.entryPoint}
        />
      ) : null}

      <ShareDialog open={shareOpen && !readOnly} onClose={() => setShareOpen(false)} title={title || t("chat.task")} conversationId={conversationId} onSharedChange={onSharedChange} />

      {layoutAnchor && (
        <LayoutMenu
          anchor={layoutAnchor}
          visible={panels}
          onToggle={togglePanel}
          onReset={resetPanels}
          onClose={() => setLayoutAnchor(null)}
        />
      )}

      {modelAnchor && (
        <ModelPicker
          anchor={modelAnchor}
          value={modelTier}
          onChange={setModelTier}
          onClose={() => setModelAnchor(null)}
          onOpenSettings={() => router.push("/settings")}
        />
      )}
    </>
  );
}
