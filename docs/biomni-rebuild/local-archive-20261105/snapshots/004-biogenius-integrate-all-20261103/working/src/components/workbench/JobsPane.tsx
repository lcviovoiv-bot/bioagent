"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card, Chip, EmptyState, Input, ScrollShadow, Typography } from "./native-ui";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
import { getPipeline } from "@/lib/pipelines/catalog";
import { FigureFrame } from "@/components/workbench/FigureFrame";
import { type ListedFile } from "@/components/workbench/FileUploader";
import { jobFigurePreviews } from "@/lib/plot/job-preview";
import { WorkflowPipeline } from "@/components/workbench/WorkflowPipeline";
import {
  parseWorkflowMeta,
  usesStepOrchestration,
  type WorkflowStage,
} from "@/lib/workflow/stages";
import { CONFIRM_COPY, PLAN_STATUS } from "@/lib/plan/status";
import { readPlanSummary } from "@/lib/plan/summary";
import { PlanSummaryList } from "@/components/workbench/PlanSummaryList";

type Job = {
  id: string;
  status: string;
  workflowStage?: string;
  workflowMetaJson?: string;
  pipelineId: string;
  planId?: string;
  logTail: string;
  cpus: number;
  createdAt?: string;
  startedAt?: string;
  endedAt?: string;
  bill?: { frozenFen: number; actualFen: number; status: string };
};

function jobStatusColor(status: string): "default" | "accent" | "success" | "warning" | "danger" {
  if (status === "completed" || status === "succeeded") return "success";
  if (status === "failed" || status === "error") return "danger";
  if (status === "running" || status === "queued" || status === "confirming") return "accent";
  if (status === "cancelled") return "warning";
  return "default";
}

function jobStatusLabel(status: string): string {
  switch (status) {
    case "queued":
      return "排队中";
    case "running":
      return "运行中";
    case "confirming":
      return "确认中";
    case "completed":
    case "succeeded":
      return "已完成";
    case "failed":
    case "error":
      return "失败";
    case "cancelled":
      return "已取消";
    default:
      return status;
  }
}

function billStatusLabel(status: string): string {
  switch (status) {
    case "frozen":
    case "running":
      return "已预冻结";
    case "settled":
      return "已结算";
    case "refunded":
      return "已退还";
    case "failed":
      return "计费异常";
    default:
      return status;
  }
}

function pipelineTitle(pipelineId: string): string {
  try {
    return getPipeline(pipelineId).name;
  } catch {
    return "分析任务";
  }
}

/** Local-time "YYYY-MM-DD HH:mm"; empty string for missing/invalid input. */
function formatDateTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 提交/开始/结束 summary line; omits parts the job does not have yet. */
function jobTimeLine(j: Pick<Job, "createdAt" | "startedAt" | "endedAt">): string {
  return [
    j.createdAt ? `提交 ${formatDateTime(j.createdAt)}` : "",
    j.startedAt ? `开始 ${formatDateTime(j.startedAt)}` : "",
    j.endedAt ? `结束 ${formatDateTime(j.endedAt)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function plotsForJob(jobId: string, plots: ListedFile[]): ListedFile[] {
  return jobFigurePreviews(jobId, plots);
}

type FocusedPlan = {
  id: string;
  projectId: string;
  pipelineId: string;
  status: string;
  /** Null for catalog drafts created before thread pairing — see orphan handling below. */
  conversationId?: string | null;
  estimateFen: number;
  cpus: number;
  memMb: number;
  timeSec: number;
  sampleCount: number;
  paramsJson: string;
};

type RuntimeRun = { id: string; planId: string | null; status: string; errorCode?: string | null };

/** Pipelines whose bundled demo data cannot complete (must match the server's fail-fast list). */
const DEMO_UNSUITABLE_PIPELINES = new Set<string>();

/**
 * Right-hand task card. Shows the chat-locked plan for a second review.
 * 批准 is the only control that freezes credits and starts orchestration.
 */
function LockedPlanTaskCard({
  planId,
  tick,
  onApproved,
}: {
  planId: string;
  tick: number;
  onApproved: () => void;
}) {
  const [plan, setPlan] = useState<FocusedPlan | null>(null);
  const [taskRun, setTaskRun] = useState<RuntimeRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [useDemoData, setUseDemoData] = useState(false);
  const [note, setNote] = useState("");
  const [bindingNote, setBindingNote] = useState("");
  const [bindableFiles, setBindableFiles] = useState<{ id: string; name: string; label?: string }[]>([]);
  const [rebindFileId, setRebindFileId] = useState("");
  const [fileQuery, setFileQuery] = useState("");

  useEffect(() => {
    setFileQuery("");
    setRebindFileId("");
  }, [planId]);

  useEffect(() => {
    if (!planId) {
      setPlan(null);
      return;
    }
    let alive = true;
    const handle = setTimeout(() => {
      void (async () => {
        const q = fileQuery.trim();
        const url = q ? `/api/plans/${planId}?q=${encodeURIComponent(q)}` : `/api/plans/${planId}`;
        const res = await fetch(url, { headers: authHeaders() });
        if (!res.ok) return;
        const data = await res.json();
        if (!alive) return;
        setPlan(data.plan || null);
        const params = (() => {
          try { return JSON.parse(data.plan?.paramsJson || "{}") as Record<string, unknown>; }
          catch { return {}; }
        })();
        if (params.taskWorkflow === "biomni" && data.plan?.projectId) {
          const runsRes = await fetch(`/api/agent-runs?projectId=${encodeURIComponent(data.plan.projectId)}&take=30`, { headers: authHeaders() });
          const runsData = runsRes.ok ? await runsRes.json() : {};
          if (!alive) return;
          const linkedRun = (runsData.runs || []).find((run: RuntimeRun) => run.planId === data.plan.id) as RuntimeRun | undefined;
          setTaskRun(linkedRun ?? null);
        } else {
          setTaskRun(null);
        }
        if (typeof data.inputBindingNotice === "string" && data.inputBindingNotice) {
          setBindingNote(data.inputBindingNotice);
        }
        setBindableFiles(Array.isArray(data.bindableFiles) ? data.bindableFiles : []);
      })();
    }, 200);
    return () => {
      alive = false;
      clearTimeout(handle);
    };
  }, [planId, tick, fileQuery]);

  if (!plan) return null;
  let workflowParams: Record<string, unknown> = {};
  try { workflowParams = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>; } catch { /* malformed plan stays in legacy handling */ }
  if (workflowParams.taskWorkflow === "biomni") {
    const planMode = workflowParams.planMode === true;
    const runtimeLabel: Record<string, string> = {
      waiting_for_approval: "等待计划检查",
      queued: "已排队",
      running: "运行中",
      completed: "已完成",
      failed: "运行失败",
      cancelled: "已取消",
      waiting_for_resource: "等待资源",
      execution_unknown: "运行状态待核查",
      funding_unknown: "预算状态待核查",
    };
    const status = taskRun?.status ?? (planMode ? "needs_review" : "no_run");
    const stateLabel = runtimeLabel[status] ?? (status === "needs_review" ? "等待计划检查" : "尚无运行记录");
    return (
      <Card className="border border-sky-600/30 bg-card p-3" data-testid="biomni-job-card">
        <div className="flex items-center justify-between gap-2">
          <Typography type="body-xs" weight="medium">BioAgent 研究任务</Typography>
          <Chip size="sm" color={status === "completed" ? "success" : status === "failed" ? "danger" : "accent"} variant="soft">{stateLabel}</Chip>
        </div>
        <Typography type="body-xs" color="muted" className="mt-2">{pipelineTitle(plan.pipelineId)}</Typography>
        {planMode && !taskRun ? <Typography type="body-xs" className="mt-1 text-sky-800 dark:text-sky-200">先规划模式已开启；请先检查计划，当前没有运行记录。</Typography> : null}
        {!planMode && !taskRun ? <Typography type="body-xs" color="muted" className="mt-1">当前没有关联的科研运行记录；对话中的任务卡会显示启动结果。</Typography> : null}
        {taskRun?.errorCode ? <Typography type="body-xs" className="mt-1 text-amber-800 dark:text-amber-200">{taskRun.errorCode}</Typography> : null}
        {taskRun?.id ? <Link className="mt-2 inline-block text-xs text-sky-700 underline dark:text-sky-300" href={`/workbench/research?runId=${encodeURIComponent(taskRun.id)}`}>查看科研运行 · {taskRun.id.slice(-12)}</Link> : null}
      </Card>
    );
  }
  if (plan.status === PLAN_STATUS.confirmed || plan.status === PLAN_STATUS.confirming) return null;
  const summary = readPlanSummary(plan);
  const ready = plan.status === PLAN_STATUS.locked;
  /** Draft with no chat thread: nothing can lock it from the pane, so offer the fix here. */
  const orphan = !ready && !plan.conversationId;
  /** Demo inputs that provably cannot finish this pipeline — block them up front. */
  const demoUnusable = DEMO_UNSUITABLE_PIPELINES.has(plan.pipelineId);

  /**
   * Give a threadless draft its own conversation, then lock it in one go.
   * Without this the card can only say "请先在对话中锁定计划" — an instruction
   * the user has no way to carry out.
   */
  async function attachAndLock() {
    if (!plan || !orphan) return;
    setBusy(true);
    setNote("");
    try {
      const attach = await fetch(`/api/plans/${plan.id}/attach-conversation`, {
        method: "POST",
        headers: authHeaders(),
      });
      const attachData = await attach.json().catch(() => ({}));
      if (!attach.ok) {
        toast.error(attachData.error || "无法为计划创建会话");
        return;
      }
      const lock = await fetch(`/api/plans/${plan.id}/lock`, { method: "POST", headers: authHeaders() });
      const lockData = await lock.json().catch(() => ({}));
      if (!lock.ok) {
        toast.error(lockData.error || "锁定失败");
        return;
      }
      setPlan({ ...plan, status: PLAN_STATUS.locked });
      toast.success("已创建会话并锁定计划，现在可批准执行");
      onApproved();
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!plan || !ready) return;
    setBusy(true);
    setNote("");
    try {
      const res = await fetch(`/api/plans/${plan.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          useDemoData,
          ...(rebindFileId && !useDemoData ? { inputFileIds: [rebindFileId] } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const message = data.error || "批准失败";
        setBindingNote(message);
        toast.error(message);
        return;
      }
      const target = String(data.computeTarget || data.job?.adapter || "");
      const where =
        target === "tianhe-yh" || target === "hpc-agent"
          ? "已提交天河。"
          : target === "biogenius"
            ? "已进入分析网关逐步编排。"
            : "";
      const healed = typeof data.inputBindingNotice === "string" ? data.inputBindingNotice : "";
      setBindingNote("");
      setNote(`${CONFIRM_COPY.approvedDetail} ${where} ${healed}`.trim());
      toast.success(`${CONFIRM_COPY.approvedDetail} ${where}`.trim());
      onApproved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border border-emerald-600/40 bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <Typography type="body-xs" weight="medium">
          {pipelineTitle(plan.pipelineId)}
        </Typography>
        <Chip size="sm" color={ready ? "warning" : "default"} variant="soft">
          {ready ? "待批准" : "未锁定"}
        </Chip>
      </div>
      <PlanSummaryList summary={summary} title={ready ? "待批准任务" : "计划摘要"} />
      <Typography type="body-xs" color="muted" className="mt-2">
        核数 {plan.cpus} · 内存 {plan.memMb} MB · 约 {Math.round(plan.timeSec / 60)} 分钟 · 样本 {plan.sampleCount}
      </Typography>
      <Typography type="body-xs" className="mt-2 text-amber-800 dark:text-amber-200/90">
        {ready ? CONFIRM_COPY.lockedHint : CONFIRM_COPY.draftHint}
      </Typography>
      <label className="mt-2 flex items-start gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={useDemoData}
          onChange={(e) => setUseDemoData(e.target.checked)}
          disabled={!ready || demoUnusable}
        />
        <span>
          {demoUnusable
            ? "本流程不支持演示数据，请上传真实数据后再批准。"
            : "未上传文件时，使用内置演示数据（FASTQ 流程为质粒模拟双端读段，会在日志里标明）"}
        </span>
      </label>
      {bindingNote ? (
        <Typography type="body-xs" className="mt-2 text-amber-800 dark:text-amber-200/90">
          {bindingNote}
        </Typography>
      ) : null}
      {bindableFiles.length || fileQuery ? (
        <label className="mt-2 block text-xs text-muted-foreground">
          改用本项目文件
          <input
            type="search"
            value={fileQuery}
            onChange={(e) => setFileQuery(e.target.value)}
            placeholder="搜索文件名或作业号，例如 deg.tsv"
            className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
          />
          <select
            className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
            value={rebindFileId}
            onChange={(e) => setRebindFileId(e.target.value)}
          >
            <option value="">不更换（保留当前绑定，含较旧的文件）</option>
            {bindableFiles.map((file) => (
              <option key={file.id} value={file.id}>
                {file.label || file.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {orphan ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void attachAndLock()}
          className="mt-3 w-full rounded-lg bg-primary py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy ? "正在挂载会话…" : "锁定并挂载会话"}
        </button>
      ) : (
        <button
          type="button"
          disabled={busy || !ready}
          onClick={() => void approve()}
          className="mt-3 w-full rounded-lg bg-emerald-600 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {ready ? (busy ? CONFIRM_COPY.approving : CONFIRM_COPY.approveButton) : CONFIRM_COPY.lockFirst}
        </button>
      )}
      {note ? (
        <Typography type="body-xs" className="mt-2 text-emerald-700">
          {note}
        </Typography>
      ) : null}
    </Card>
  );
}

export function JobsPane({
  tick,
  focusPlanId = "",
  onWallet,
  onApproved,
  onRequestRevise,
  plots = [],
}: {
  tick: number;
  focusPlanId?: string;
  onWallet: () => void;
  onApproved?: () => void;
  onRequestRevise?: () => void;
  plots?: ListedFile[];
}) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [current, setCurrent] = useState<Job | null>(null);

  async function load() {
    const res = await fetch("/api/jobs", { headers: authHeaders() });
    const data = await res.json();
    setJobs(data.jobs || []);
    if (data.jobs?.[0]) {
      const one = await fetch(`/api/jobs/${data.jobs[0].id}`, { headers: authHeaders() }).then((r) => r.json());
      setCurrent(one.job);
      onWallet();
    }
  }

  useEffect(() => {
    load();
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [tick]);

  const meta = current ? parseWorkflowMeta(current.workflowMetaJson) : {};
  const orchestration =
    current && (usesStepOrchestration(current.pipelineId) || meta.orchestration || Boolean(meta.steps?.length));
  const needsRevise =
    current &&
    (current.workflowStage === "revise_draft" || meta.checkFailed || current.status === "failed");

  return (
    <section className="flex min-h-0 flex-col bg-background text-foreground">
      <div className="border-b border-border px-3 py-2">
        <Typography type="body-xs" color="muted" className="uppercase tracking-wider">
          任务 / 账单 / 结果
        </Typography>
      </div>
      {/*
       * The selected job's detail used to render *after* the job list, so with
       * more than a couple of tasks you had to scroll to the bottom of the dock
       * to see what you had just clicked. It now lives outside the scrolling
       * region: clicking a card reveals the detail immediately, and it stays
       * put while the list below is browsed.
       */}
      {current && (
        <div className="max-h-[55%] shrink-0 overflow-y-auto border-b border-border p-3">
          <Card className="border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <Typography type="body-xs" weight="medium">
                {pipelineTitle(current.pipelineId)}
              </Typography>
              <Chip size="sm" color={jobStatusColor(current.status)} variant="soft">
                {jobStatusLabel(current.status)}
              </Chip>
            </div>
            {(current.createdAt || current.startedAt || current.endedAt) && (
              <Typography type="body-xs" color="muted" className="mt-0.5">
                {jobTimeLine(current)}
              </Typography>
            )}
            <div className="mt-2">
              <WorkflowPipeline
                current={(current.workflowStage || "execute") as WorkflowStage}
                compact={!orchestration}
                steps={orchestration ? meta.steps : undefined}
                onRevise={
                  needsRevise
                    ? () => {
                        onRequestRevise?.();
                        toast.message("修订并再确认", {
                          description: "智生将根据日志起草修订计划；确认后才会再次预冻结。",
                        });
                      }
                    : undefined
                }
              />
            </div>
            {current.bill && (
              <Typography type="body-xs" color="muted" className="mt-1">
                冻结 {(current.bill.frozenFen / 100).toFixed(2)} · 实结 {(current.bill.actualFen / 100).toFixed(2)} ·{" "}
                {billStatusLabel(current.bill.status)}
              </Typography>
            )}
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">
              {current.logTail || "等待日志…"}
            </pre>
            {needsRevise && (
              <button
                type="button"
                className="mt-2 w-full rounded-md border border-amber-400 bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
                onClick={() => {
                  onRequestRevise?.();
                  toast.message("修订并再确认");
                }}
              >
                修订并再确认
              </button>
            )}
            {current.status === "failed" && !needsRevise && (
              <Typography type="body-xs" className="mt-2 text-amber-800 dark:text-amber-200/90">
                任务失败。可在左侧对智生说「根据日志修订计划」；修订后仍须确认才会再次预冻结积分。
              </Typography>
            )}
            {plotsForJob(current.id, plots).map((f) => (
              <FigureFrame key={f.id} name={f.name} relPath={f.relPath || ""} />
            ))}
            {current.status === "completed" && (
              <a
                className="mt-2 inline-block text-xs text-sky-700 underline dark:text-sky-300"
                href={`/api/jobs/${current.id}/download`}
              >
                下载交付包
              </a>
            )}
          </Card>
        </div>
      )}
      <ScrollShadow className="min-h-0 flex-1 space-y-3 p-3">
        {focusPlanId ? (
          <LockedPlanTaskCard planId={focusPlanId} tick={tick} onApproved={() => onApproved?.()} />
        ) : null}
        {jobs.length === 0 && !current && !focusPlanId ? (
          <EmptyState className="rounded-xl border border-border bg-card py-8 text-center">
            <Typography type="body-sm" color="muted">
              暂无任务。在对话中锁定计划并在此批准后，任务会出现在这里。
            </Typography>
          </EmptyState>
        ) : null}
        {jobs.map((j) => (
          <Card
            key={j.id}
            role="button"
            tabIndex={0}
            className="w-full cursor-pointer border border-border bg-card px-3 py-2 text-left hover:border-sky-400 dark:hover:border-sky-700"
            onClick={async () => {
              const one = await fetch(`/api/jobs/${j.id}`, { headers: authHeaders() }).then((r) => r.json());
              setCurrent(one.job);
            }}
            onKeyDown={(e: React.KeyboardEvent) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                void (async () => {
                  const one = await fetch(`/api/jobs/${j.id}`, { headers: authHeaders() }).then((r) => r.json());
                  setCurrent(one.job);
                })();
              }
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <Typography type="body-xs">{pipelineTitle(j.pipelineId)}</Typography>
              <Chip size="sm" color={jobStatusColor(j.status)} variant="soft">
                {jobStatusLabel(j.status)}
              </Chip>
            </div>
            {(j.createdAt || j.startedAt) && (
              <Typography type="body-xs" color="muted" className="mt-0.5">
                {jobTimeLine(j)}
              </Typography>
            )}
          </Card>
        ))}
      </ScrollShadow>
    </section>
  );
}
