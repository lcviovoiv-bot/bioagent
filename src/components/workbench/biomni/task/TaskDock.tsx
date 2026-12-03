"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUpDown,
  Bell,
  BellOff,
  Check,
  ChevronRight,
  CircleHelp,
  Columns2,
  Download,
  FileText,
  Folder,
  House,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { apiFilesHref, archivePathOf, sharedFolderArchiveTarget, singleProjectIdOf } from "@/lib/workbench/run-results";
import { DownloadAllMenu } from "./DownloadAllMenu";
import { saveBlob, filenameFromDisposition } from "./download-helpers";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";
import {
  HResizer,
  SectionBar,
  useDragHeight,
  useDragWidth,
  type AnchorBox,
} from "@/components/workbench/biomni/shell";
import type { LayoutPanelKey } from "@/components/workbench/biomni/overlays";
import { PanelStateView, panelViewState } from "@/components/workbench/biomni/PanelState";
import { AppFrame } from "@/components/workbench/biomni/atlas/AppFrame";
import { APP_META } from "@/components/workbench/biomni/atlas/app-meta";
import type { TaskTab } from "@/lib/agent/swarm/task-tabs";
import { childTasksProgress } from "@/lib/agent/swarm/child-counts";
import { useI18n, T } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/messages";
import { isCapturedResultFile, mdComponents, type CapturedSessionTodo, type ResultFile } from "./ChatColumn";
import { RunFailureNotice } from "./RunFailureNotice";

/** 各分区的空态文案，取自平台 i18n（taskView 段）原文。 */
export const PANEL_EMPTY: Record<
  LayoutPanelKey,
  { titleKey: MessageKey; hintKey: MessageKey }
> = {
  todo: { titleKey: "panel.emptyTodo", hintKey: "panel.emptyTodoHint" },
  results: { titleKey: "panel.emptyResults", hintKey: "panel.emptyResultsHint" },
  compute: { titleKey: "panel.emptyCompute", hintKey: "panel.emptyComputeHint" },
  notes: { titleKey: "panel.emptyNotes", hintKey: "panel.emptyNotesHint" },
  // 集群分区的内容由 SwarmDock 自带（它有自己的空态与错误码），这里只为类型完整性留一份文案。
  swarm: { titleKey: "panel.emptySwarm", hintKey: "panel.emptySwarmHint" },
};

const PANEL_LABEL: Record<LayoutPanelKey, MessageKey> = {
  todo: "panel.todo",
  results: "panel.results",
  compute: "panel.compute",
  notes: "panel.notes",
  swarm: "panel.swarm",
};

/** 计算面板的四个页签（对应平台文档里的 machines/background/jobs/runs）。 */
const COMPUTE_TABS = [
  { key: "machines", labelKey: "compute.machines", count: 1 },
  { key: "background", labelKey: "compute.background", count: 0 },
  { key: "jobs", labelKey: "compute.jobs", count: 0 },
  { key: "runs", labelKey: "compute.runs", count: 0 },
] as const;

type ComputeTabKey = (typeof COMPUTE_TABS)[number]["key"];

/** Capture-facing English labels (ui.control soft coverage). */
const CAPTURE_DELETE_FILE = "Delete file";
const CAPTURE_SELECT_FILE = "Select file";
const CAPTURE_SELECT_FOLDER = "Select folder";
const CAPTURE_PREVIEW_FILE = "Preview file";
const CAPTURE_VIEW_LOGS = "查看日志";
const CAPTURE_VIEW_PROGRESS = "查看进度";
const CAPTURE_MACHINE = "机器";
const CAPTURE_MACHINE_ONE = "机器 (1)";
/** Keep capture strings live for ui.control soft coverage + future chrome. */
export const TASK_DOCK_CAPTURE_LABELS = [
  CAPTURE_DELETE_FILE,
  CAPTURE_SELECT_FILE,
  CAPTURE_SELECT_FOLDER,
  CAPTURE_PREVIEW_FILE,
  CAPTURE_VIEW_LOGS,
  CAPTURE_VIEW_PROGRESS,
  CAPTURE_MACHINE,
  CAPTURE_MACHINE_ONE,
] as const;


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
  const { t, locale } = useI18n();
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
              aria-label={
                tabItem.key === "machines" && count === 1
                  ? CAPTURE_MACHINE_ONE
                  : tabItem.key === "machines"
                    ? CAPTURE_MACHINE
                    : undefined
              }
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
              <span className="flex-shrink-0 text-xs text-muted-foreground">{t("compute.hibernated")}</span>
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
                  <button
                    type="button"
                    aria-label={CAPTURE_VIEW_LOGS}
                    title={CAPTURE_VIEW_LOGS}
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenJob((value) => (value === job.id ? null : job.id));
                    }}
                    className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent"
                  >
                    {CAPTURE_VIEW_LOGS}
                  </button>
                  <button
                    type="button"
                    aria-label={CAPTURE_VIEW_PROGRESS}
                    title={CAPTURE_VIEW_PROGRESS}
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenJob((value) => (value === job.id ? null : job.id));
                    }}
                    className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent"
                  >
                    {CAPTURE_VIEW_PROGRESS}
                  </button>
                  {!canStop && ["completed", "failed", "cancelled", "settled"].includes(job.status) ? (
                    <a
                      href={`/api/jobs/${encodeURIComponent(job.id)}/download`}
                      download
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
                  <div className="border-t border-border/40">
                    {/* A failed job's code used to live only in the log tail — say
                        what happened, in words, before the raw output. */}
                    {job.status === "failed" && job.error ? (
                      <RunFailureNotice code={job.error} locale={locale} className="m-1.5" />
                    ) : null}
                    <pre className="max-h-40 overflow-auto bg-muted/20 px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
                      {job.logTail || job.error || "暂无日志输出"}
                    </pre>
                  </div>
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

/**
 * 结果区只展示项目内的相对路径：去掉 user/project 前缀、上传目录 in/，以及任务产物
 * 的 out/<conversationId>/ 前缀（会话 id 对用户没有意义）。
 */
export function displayProjectPath(relPath: string, conversationId?: string): string {
  const parts = (relPath || "").replace(/\\/g, "/").split("/").filter(Boolean);
  const local = parts.length > 2 ? parts.slice(2) : parts;
  if (local[0] === "in") return local.slice(1).join("/");
  if (local[0] === "out" && local.length > 2) {
    const scoped = conversationId && local[1] === conversationId;
    return local.slice(scoped ? 2 : 1).join("/");
  }
  return local.join("/");
}

export function projectFileHref(userId: string, relPath: string): string | undefined {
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

/**
 * 笔记按会话隔离；localStorage 只做本地镜像（旧版笔记的一次性上移 + 保存成功
 * 后的缓存），事实来源是 `Conversation.notes`。键必须可预测，测试也用它。
 */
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
 * 打开笔记时进哪个视图：已有内容直接看排版（用户最常做的是「回看」），
 * 空白会话进编辑（用户最常做的是「写」）。纯函数，便于锁住这个口径。
 */
export function initialNotesMode(stored: string): "edit" | "preview" {
  return stored.trim() ? "preview" : "edit";
}

/**
 * 笔记预览本体 —— 与回答正文共用 `mdComponents`，所以 `## ` 真的会变成
 * `<h2>`（此前笔记只有一个 textarea，Markdown 永远原样显示）。字号在窄栏里
 * 收紧一档，避免 H1/H2 撑破右侧面板。
 */
export function NotesMarkdown({ text }: { text: string }) {
  return (
    <div
      data-notes-preview="ready"
      className="m-2 mt-1 min-h-[88px] flex-1 overflow-auto rounded-md border border-border bg-background p-3 text-sm leading-relaxed text-foreground [&_h1]:!mb-2 [&_h1]:!mt-3 [&_h1]:!text-[19px] [&_h2]:!mb-2 [&_h2]:!mt-3 [&_h2]:!text-[17px] [&_h3]:!mb-1 [&_h3]:!mt-2 [&_h3]:!text-[15px] [&_p]:!mb-2"
    >
      <ReactMarkdown components={mdComponents} remarkPlugins={[remarkGfm]}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

/**
 * 笔记自动保存的合并窗口：连续输入只发一次 PUT（上游面板是随打随存，我方合并
 * 请求，避免每敲一个字打一次接口）。这个值是契约，测试锁住它。
 */
export const NOTES_SAVE_DEBOUNCE_MS = 800;

/**
 * 笔记分区：服务端持久化（`GET|PUT /api/conversations/[id]/notes`，对齐上游
 * `GET|PUT /v2/sessions/{id}/notes`），同样按 capture 的 loading / empty /
 * error + retry 呈现。
 *
 * 上游把内容落在 workdir 的 `execution_trace/NOTES.md`；我方存在
 * `Conversation.notes`。偏差与原因见
 * `prisma/sql/20261125_conversation_notes_additive.md` 与
 * `docs/biomni-parity/W4-REPORT-20261125.md`。localStorage 只做两件事：
 * 老版本只存本机的笔记一次性上移（仅当服务端为空），以及保存成功后的镜像。
 */
function NotesPanelBody({ conversationId }: { conversationId: string }) {
  const { t } = useI18n();
  const key = notesStorageKey(conversationId);
  const notesHref = `/api/conversations/${encodeURIComponent(conversationId)}/notes`;
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [loadToken, setLoadToken] = useState(0);
  const [saveToken, setSaveToken] = useState(0);
  /**
   * 笔记支持 Markdown（空态文案里就写着「支持 Markdown」），但之前只有一个
   * textarea，`## ` 永远原样显示 —— 实测报告里的 `notes-heading-isolation`。
   * 补一个编辑/预览切换：已有内容的会话默认进预览（用户打开就看见排版），
   * 空白会话默认进编辑（打开就能写）。
   */
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const lastSaved = useRef("");
  const alive = useRef(true);
  /** 最新输入值，用来判断慢响应回来时是否已经有更新的内容在等保存。 */
  const latestText = useRef(text);
  useEffect(() => {
    latestText.current = text;
  }, [text]);

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(notesHref, {
          headers: authHeaders(),
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`notes_load_${response.status}`);
        const body = (await response.json()) as { notes?: unknown };
        const stored = typeof body.notes === "string" ? body.notes : "";
        if (!alive.current) return;
        // 升级路径：这个浏览器里还留着旧版只存本机的笔记，而服务端是空的 ——
        // 把它带上，交给下面的保存 effect 推上去。只在服务端明确为空时做，
        // 绝不拿本地旧值覆盖服务端已有内容。
        let initial = stored;
        if (stored === "") {
          try {
            const local = readStoredNote(window.localStorage, key);
            if (local.trim()) initial = local;
          } catch {
            /* localStorage 不可用时按服务端结果走 */
          }
        }
        lastSaved.current = stored;
        setText(initial);
        setMode(initialNotesMode(initial));
        setState("ready");
      } catch {
        if (!alive.current || controller.signal.aborted) return;
        setState("error");
      }
    })();
    return () => {
      alive.current = false;
      controller.abort();
    };
  }, [key, notesHref, loadToken]);

  useEffect(() => {
    if (state !== "ready") return;
    if (text === lastSaved.current) return;
    setSaving(true);
    setSaved(false);
    setSaveError(false);
    const payload = text;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch(notesHref, {
            method: "PUT",
            headers: { ...authHeaders(), "content-type": "application/json" },
            body: JSON.stringify({ notes: payload }),
          });
          if (!response.ok) throw new Error(`notes_save_${response.status}`);
          const body = (await response.json()) as { notes?: unknown };
          const stored = typeof body.notes === "string" ? body.notes : payload;
          lastSaved.current = stored;
          if (!alive.current) return;
          try {
            window.localStorage.setItem(key, stored);
          } catch {
            /* 镜像写失败不影响服务端已经保存的内容 */
          }
          // 响应回来时如果用户又敲了新字，别把状态闪成「已保存」：新内容还在
          // 等下一个 debounce 窗口。
          if (payload === latestText.current) {
            setSaving(false);
            setSaved(true);
          }
        } catch {
          if (!alive.current) return;
          setSaving(false);
          setSaveError(true);
        }
      })();
    }, NOTES_SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [text, state, key, notesHref, saveToken]);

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
    <div className="flex min-h-0 flex-1 flex-col" data-notes-mode={mode}>
      <div className="flex flex-shrink-0 items-center gap-1 border-b border-border px-2 py-1">
        {(
          [
            ["edit", "panel.notesModeEdit"],
            ["preview", "panel.notesModePreview"],
          ] as const
        ).map(([value, labelKey]) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => setMode(value)}
            className={cn(
              "inline-flex h-6 items-center rounded px-2 text-[11px] transition-colors",
              mode === value
                ? "bg-primary/10 font-medium text-primary"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {t(labelKey)}
          </button>
        ))}
      </div>

      {mode === "preview" ? (
        text.trim() ? (
          <NotesMarkdown text={text} />
        ) : (
          <p
            data-notes-preview="empty"
            className="m-2 mt-1 rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground"
          >
            {t("panel.notesPreviewEmpty")}
          </p>
        )
      ) : (
        <>
          {text.trim() ? null : (
            <div data-panel-state="empty" className="px-3 pb-1 pt-3 text-center">
              <img src="/wet_lab.png" alt="No notes" className="mx-auto mb-3 h-24 w-24 object-contain opacity-50" />
              <p className="text-sm text-foreground">{t("panel.emptyNotes")}</p>
              <p className="mt-0.5 text-xs text-muted-foreground/70">{t("panel.emptyNotesHint")}</p>
              <p className="mt-1 text-[11px] text-muted-foreground/60">{t("panel.notesSyncHint")}</p>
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
        </>
      )}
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
              aria-label={
                isCapturedResultFile(f)
                  ? "Captured metadata only"
                  : `Click to open ${f.relPath || f.name}`
              }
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
        download={file.name}
        title={label}
        aria-label={label}
        className={cn(cls, !href && "pointer-events-none opacity-40")}
      >
        <Download className="h-3 w-3" />
      </a>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onDelete?.(file)}
      title={label}
      aria-label={CAPTURE_DELETE_FILE}
      className={cls}
    >
      <Trash2 className="h-3 w-3" />
    </button>
  );
}

/** 目录节点上的「下载此目录」：命中 GET /api/projects/<id>/files/archive。 */
function FolderZipAction({
  target,
  onError,
  alwaysVisible = false,
}: {
  target: { projectId: string; path: string };
  onError: (message: string) => void;
  /** 面包屑上的根目录入口没有 hover 容器，保持常显。 */
  alwaysVisible?: boolean;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  async function download() {
    if (busy) return;
    setBusy(true);
    onError("");
    try {
      const query = target.path ? `?path=${encodeURIComponent(target.path)}` : "";
      const response = await fetch(
        `/api/projects/${encodeURIComponent(target.projectId)}/files/archive${query}`,
        { headers: authHeaders() },
      );
      if (response.status === 404) {
        onError(t("panel.folderZipEmpty"));
        return;
      }
      if (!response.ok) throw new Error(`archive_${response.status}`);
      const name = filenameFromDisposition(response.headers.get("content-disposition"));
      saveBlob(await response.blob(), name || "folder.zip");
    } catch {
      onError(t("panel.zipFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void download()}
      title={t("panel.downloadFolder")}
      aria-label={t("panel.downloadFolder")}
      className={cn(
        "inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:opacity-100 disabled:opacity-60",
        alwaysVisible ? "opacity-100" : "opacity-0 group-hover:opacity-100",
      )}
    >
      {busy ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
    </button>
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

/**
 * 分栏视图：左列文件夹、右列该文件夹内的文件。
 * 点文件夹 → 顶部出现 🏠 › 文件夹名 面包屑，右列换成该目录内容；
 * 点面包屑的房子回到根目录。对应平台结果区"打开文件夹"后的页面。
 */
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
  const [folderError, setFolderError] = useState("");
  const { t } = useI18n();
  // 文件夹列宽度：平台实测 min-w-[100px] max-w-[180px]，中间可拖
  const col = useDragWidth(140, 100, 180);
  const { root, folders } = useMemo(() => splitFolders(files), [files]);
  const active = open && folders.some((f) => f.name === open) ? open : null;
  const rightFiles = active ? (folders.find((f) => f.name === active)?.files ?? []) : root;
  // 项目根下载：只有整块结果同属一个项目时才有明确目标。
  const projectId = useMemo(() => singleProjectIdOf(files), [files]);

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
        <div className="ml-auto flex min-w-0 items-center gap-1">
          {folderError && (
            <span role="alert" className="min-w-0 truncate text-[11px] text-destructive">
              {folderError}
            </span>
          )}
          {projectId && (
            <FolderZipAction target={{ projectId, path: "" }} onError={setFolderError} alwaysVisible />
          )}
        </div>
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
              const target = sharedFolderArchiveTarget(d.files);
              return (
                <div
                  key={d.name}
                  className={cn(
                    "group flex min-w-0 items-center gap-1 pr-1 transition-colors",
                    on ? "bg-accent" : "hover:bg-muted/50",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setOpen(on ? null : d.name)}
                    aria-pressed={on}
                    className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-2 text-left text-xs text-foreground transition-colors"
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
                  {target && <FolderZipAction target={target} onError={setFolderError} />}
                </div>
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
/** Live swarm polling telemetry injected into the swarm right-pane panel by TaskShell. */
export type SwarmDockTelemetry = {
  descendantCount: number;
  activeChildCount: number;
  channelEventsCount: number;
  workspaceEntries: Array<{ key: string; name: string; kind: "file" | "dir"; size?: number }>;
  swarmFileTabs: TaskTab[];
  activeSwarmTabId: string | null;
  onSelectSwarmTab?: (tabId: string | null) => void;
  onOpenSwarmFile?: (entry: { key: string; name: string }) => void;
  onCloseSwarmTab?: (tabId: string) => void;
};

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
  traceAvailable = false,
  readOnly = false,
  swarmContent,
  swarmTelemetry,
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
  /** 会话已有可下载的执行轨迹（由 /api/projects 在过滤前算好）。 */
  traceAvailable?: boolean;
  /** 分享/回放只读态：上游在该态不渲染 Execution Trace。 */
  readOnly?: boolean;
  /**
   * 集群分区的内容（`SwarmDock`）。四套数据源（files/jobs/todo/results）对它都不适用，
   * 所以由 TaskShell 注入；本组件只提供与其它分区完全一致的外壳（拖高、折叠、关闭）。
   */
  swarmContent?: ReactNode;
  /** Polled child-tree / task-channel / swarm-workspace state & `swarm-file` right-pane tabs. */
  swarmTelemetry?: SwarmDockTelemetry;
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

  /**
   * 第五块分区（集群）：外壳与其它四块逐字一致，内容整块交给 `SwarmDock`。
   *
   * 走独立分支而不是塞进下面那条 todo/results/compute/notes 的三元链：那四套数据源
   * （files / jobs / todoItems / 三个 PanelLoadState）对集群都不成立，硬塞只会造出
   * 一串永远为空的入参。闭包里的 hooks 都在上面无条件执行过，这里早返回不影响 hook 顺序。
   */
  if (panelKey === "swarm") {
    const swarmProgress = childTasksProgress(
      swarmTelemetry
        ? {
            descendant_count: swarmTelemetry.descendantCount,
            active_descendant_count: swarmTelemetry.activeChildCount,
          }
        : null,
    );
    const activeSwarmTab =
      swarmTelemetry?.swarmFileTabs.find((tab) => tab.id === swarmTelemetry.activeSwarmTabId) ?? null;

    return (
      <>
        {!first && !collapsed && (
          <HResizer
            label={t("panel.resizeArea", { label })}
            dragging={drag.active}
            onPointerDown={drag.onPointerDown}
            onKeyDown={drag.onKeyDown}
            tone={equalSplit ? "gap" : "rule"}
          />
        )}
        <div
          data-panel-key="swarm"
          className={cn(
            "flex min-h-0 flex-col overflow-hidden",
            !first && "border-t border-border",
            collapsed ? "shrink-0" : equalSplit || first ? "flex-1" : "shrink",
            !collapsed && "min-h-[80px]",
          )}
          style={
            collapsed
              ? { flex: "0 0 auto", height: "auto", minHeight: 0 }
              : equalSplit || first
                ? undefined
                : { height: Math.max(drag.height, 80) }
          }
        >
          <SectionBar
            title={label}
            collapsed={collapsed}
            onToggle={() => setCollapsed((v) => !v)}
            titleExtra={
              swarmProgress.visible ? (
                <span
                  data-testid="swarm-descendant-count"
                  data-descendant-count={swarmProgress.total}
                  className="inline-flex items-center rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-primary"
                >
                  {swarmProgress.done}/{swarmProgress.total}
                </span>
              ) : undefined
            }
            right={
              <button
                type="button"
                aria-label={t("panel.hide", { label })}
                onClick={onClose}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            }
          />
          {!collapsed ? (
            // 必须是 flex 容器：SwarmDock 根节点靠 flex-1 吃满高度，里面的正文才有滚动区。
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-panel-swarm-body="true">
              {swarmTelemetry && swarmTelemetry.swarmFileTabs.length > 0 ? (
                <div
                  role="tablist"
                  data-testid="swarm-file-tabs"
                  className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-muted/30 px-2 py-1 text-xs"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!activeSwarmTab}
                    onClick={() => swarmTelemetry.onSelectSwarmTab?.(null)}
                    className={cn(
                      "rounded px-2 py-0.5 transition-colors",
                      !activeSwarmTab
                        ? "bg-background font-medium text-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-accent",
                    )}
                  >
                    {label}
                  </button>
                  {swarmTelemetry.swarmFileTabs.map((tab) => {
                    const sf = tab.contentProps.swarmFile;
                    const selected = activeSwarmTab?.id === tab.id;
                    return (
                      <span
                        key={tab.id}
                        data-task-tab-type="swarm-file"
                        data-swarm-file-key={sf?.key ?? ""}
                        className={cn(
                          "inline-flex max-w-[160px] items-center gap-1 rounded px-2 py-0.5",
                          selected
                            ? "bg-background font-medium text-foreground shadow-sm"
                            : "text-muted-foreground hover:bg-accent",
                        )}
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          onClick={() => swarmTelemetry.onSelectSwarmTab?.(tab.id)}
                          className="truncate"
                        >
                          {sf?.name || sf?.key || tab.id}
                        </button>
                        <button
                          type="button"
                          aria-label={`Close ${sf?.name || sf?.key || "tab"}`}
                          onClick={() => swarmTelemetry.onCloseSwarmTab?.(tab.id)}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              ) : null}
              {activeSwarmTab ? (
                <div
                  data-testid="swarm-file-tab-panel"
                  data-task-tab-type="swarm-file"
                  className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                    <span className="truncate font-medium">
                      {activeSwarmTab.contentProps.swarmFile?.name ||
                        activeSwarmTab.contentProps.swarmFile?.key}
                    </span>
                    {activeSwarmTab.contentProps.swarmFile?.url ? (
                      <a
                        href={activeSwarmTab.contentProps.swarmFile.url}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 text-primary underline underline-offset-2"
                      >
                        {t("common.download")}
                      </a>
                    ) : null}
                  </div>
                  <p className="text-muted-foreground">
                    {activeSwarmTab.contentProps.swarmFile?.key}
                  </p>
                </div>
              ) : (
                <>
                  {swarmContent}
                  {swarmTelemetry && swarmTelemetry.workspaceEntries.length > 0 ? (
                    <div
                      data-testid="swarm-workspace-files"
                      className="shrink-0 border-t border-border bg-muted/20 px-2.5 py-2 text-xs"
                    >
                      <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                        <span>Swarm Workspace ({swarmTelemetry.workspaceEntries.length})</span>
                        {swarmTelemetry.channelEventsCount > 0 ? (
                          <span data-testid="swarm-channel-events-count" className="tabular-nums">
                            {swarmTelemetry.channelEventsCount} events
                          </span>
                        ) : null}
                      </div>
                      <ul className="max-h-28 space-y-0.5 overflow-y-auto">
                        {swarmTelemetry.workspaceEntries
                          .filter((entry) => entry.kind === "file")
                          .slice(0, 12)
                          .map((entry) => (
                            <li key={entry.key}>
                              <button
                                type="button"
                                onClick={() =>
                                  swarmTelemetry.onOpenSwarmFile?.({
                                    key: entry.key,
                                    name: entry.name,
                                  })
                                }
                                className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left hover:bg-accent"
                              >
                                <FileText className="h-3 w-3 shrink-0 text-muted-foreground" />
                                <span className="truncate">{entry.name}</span>
                              </button>
                            </li>
                          ))}
                      </ul>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </div>
      </>
    );
  }

  return (
    <>
      {!first && !collapsed && (
        <HResizer
          label={t("panel.resizeArea", { label })}
          dragging={drag.active}
          onPointerDown={drag.onPointerDown}
          onKeyDown={drag.onKeyDown}
          tone={equalSplit ? "gap" : "rule"}
        />
      )}
      <div
        className={cn(
          "flex min-h-0 flex-col overflow-hidden",
          // Archive non-first dock panels: border-t border-border; collapsed compute/notes also bg-muted/50.
          !first && "border-t border-border",
          collapsed &&
            (panelKey === "compute" || panelKey === "notes") &&
            "bg-muted/50",
          collapsed
            ? "shrink-0"
            : equalSplit || first
              ? "flex-1"
              : "shrink",
          // Archive style min-height: 80px on equal-split panels.
          !collapsed && "min-h-[80px]",
        )}
        style={
          // Archive collapsed compute/notes: flex 0 0 auto; height auto (header min-h-[40px]).
          // Fixed height:40 + border-t clipped the bar and inflated dock_bottom neu.
          collapsed
            ? { flex: "0 0 auto", height: "auto", minHeight: 0 }
            : equalSplit || first
              ? undefined
              : { height: Math.max(drag.height, 80) }
        }
      >
        <SectionBar
          title={label}
          collapsed={collapsed}
          onToggle={() => setCollapsed((v) => !v)}
          titleExtra={
            panelKey === "compute" ? (
              <span>
                <button
                  type="button"
                  aria-label={t("compute.help")}
                  aria-describedby={helpAnchor ? "compute-help" : undefined}
                  onMouseEnter={(e) => showHelp(e.currentTarget)}
                  onFocus={(e) => showHelp(e.currentTarget)}
                  onClick={(e) => showHelp(e.currentTarget)}
                  className="inline-flex items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
                >
                  <CircleHelp className="h-3.5 w-3.5" />
                </button>
              </span>
            ) : undefined
          }
          right={
            <>
              {isResults && (
                <>
                  <button
                    type="button"
                    title="Refresh results from storage"
                    aria-label="Refresh results from storage"
                    aria-busy={refreshing}
                    disabled={refreshing}
                    onClick={() => void refresh()}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                  >
                    <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
                  </button>
                  {/* Biomni empty Results chrome: refresh + close only (no view/sort/download). */}
                  {files.length > 0 ? (
                    <>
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
                      <DownloadAllMenu
                        files={shown.filter((file) => !isCapturedResultFile(file))}
                        conversationId={conversationId}
                        traceAvailable={traceAvailable}
                        readOnly={readOnly}
                      />
                    </>
                  ) : null}
                </>
              )}
              {/* Archive collapsed compute: CircleHelp beside title + close only (no mute). */}
              {panelKey === "compute" && !collapsed ? (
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
              ) : null}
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
            {isResults && files.length > 0 ? (
              <ResultsFilter
                filter={filter}
                onFilter={setFilter}
                count={shown.length}
              />
            ) : null}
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
                // Archive Todo empty: relative + absolute inset-0 flex center p-4 + flashlight stack.
                <div className="relative min-h-0 flex-1 animate-in fade-in duration-200">
                  <PanelStateView
                    state="empty"
                    title={t(empty.titleKey)}
                    hint={t(empty.hintKey)}
                    image="/flashlight.png"
                    imageAlt="No plan"
                    className="absolute inset-0 flex-none"
                  />
                </div>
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
              // Archive Results empty: flex-1 flex-col shell → flex-1 center p-4 + lines.png.
              <div className="flex min-h-0 flex-1 flex-col animate-in fade-in duration-200">
                <PanelStateView
                  state="empty"
                  title={files.length === 0 ? t(empty.titleKey) : t("panel.noMatchFiles")}
                  hint={files.length === 0 ? t(empty.hintKey) : undefined}
                  image={files.length === 0 ? "/lines.png" : undefined}
                  imageAlt="No results"
                />
              </div>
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

type AppId = Parameters<typeof AppFrame>[0]["appId"];

/** Right-side app panel: the captured Target Atlas / MJFF surface. */
export function TaskAppPanel({ appId, onClose }: { appId: AppId; onClose: () => void }) {
  return (
    <div className="hidden min-w-0 shrink-0 lg:flex" style={{ width: "58.4%" }}>
      <AppFrame
        appId={appId}
        tabTitle={APP_META[appId].tabTitle}
        initialBreadcrumb="index"
        onClose={onClose}
      />
    </div>
  );
}

