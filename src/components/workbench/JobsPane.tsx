"use client";

import { useEffect, useState } from "react";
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
import { CONFIRM_COPY } from "@/lib/plan/status";
import { T } from "@/lib/i18n";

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

/** A run awaiting its approval, plus the snapshot sealed in revision 1. */
type PendingRun = {
  id: string;
  status: string;
  inputHash: string;
  budgetJson: string;
};

type RunSnapshot = {
  pipelineId?: string;
  cpus?: number;
  memMb?: number;
  timeSec?: number;
  sampleCount?: number;
  estimateFen?: number;
  scientificReview?: { warnings?: string[] };
};

type RunRevision = {
  revision: number;
  status: string;
  inputHash: string;
  budgetJson: string;
  planJson: string;
};

/**
 * Right-hand card for a run that is waiting for its approval.
 *
 * There is no lock step and no second draft: the run and its sealed revision 1
 * *are* the plan. The card echoes back exactly the hash and budget the server
 * sealed, and the approve route re-verifies both before it queues anything —
 * so what the user sees here is what gets executed.
 */
function PendingRunCard({
  runId,
  tick,
  onApproved,
}: {
  runId: string;
  tick: number;
  onApproved: () => void;
}) {
  const [run, setRun] = useState<PendingRun | null>(null);
  const [revision, setRevision] = useState<RunRevision | null>(null);
  const [snapshot, setSnapshot] = useState<RunSnapshot>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!runId) {
      setRun(null);
      setRevision(null);
      return;
    }
    let alive = true;
    void (async () => {
      const res = await fetch(`/api/agent-runs/${encodeURIComponent(runId)}`, { headers: authHeaders() });
      if (!res.ok) return;
      const data = (await res.json()) as { run?: PendingRun; revisions?: RunRevision[] };
      if (!alive) return;
      setRun(data.run ?? null);
      const sealed = (data.revisions ?? []).find((item) => item.revision === 1) ?? null;
      setRevision(sealed);
      if (sealed) {
        try {
          setSnapshot(JSON.parse(sealed.planJson) as RunSnapshot);
        } catch {
          setSnapshot({});
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [runId, tick]);

  if (!run || run.status !== "waiting_for_approval" || !revision) return null;

  const warnings = snapshot.scientificReview?.warnings ?? [];

  async function approve() {
    if (!run || !revision) return;
    setBusy(true);
    setNote("");
    try {
      const res = await fetch(`/api/agent-runs/${encodeURIComponent(run.id)}/plans/1/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          inputHash: revision.inputHash,
          // The sealed budget, not a re-derivation: the route compares it.
          budget: JSON.parse(revision.budgetJson || "{}"),
          // Clicking 批准 is the acknowledgement; the warnings stay visible above.
          acknowledgedWarnings: warnings,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setNote(data.error || "批准失败");
        toast.error(data.error || "批准失败");
        return;
      }
      toast.success(CONFIRM_COPY.approvedDetail);
      onApproved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border border-emerald-600/40 bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <Typography type="body-xs" weight="medium">
          {pipelineTitle(snapshot.pipelineId || "")}
        </Typography>
        <Chip size="sm" color="warning" variant="soft">
          待批准
        </Chip>
      </div>
      <Typography type="body-xs" color="muted" className="mt-2">
        <T>{"核数"}</T>{snapshot.cpus ?? 1} <T>{"· 内存"}</T>{snapshot.memMb ?? 1024}
        <T>{" MB · 约"}</T>{Math.round((snapshot.timeSec ?? 600) / 60)} <T>{"分钟 · 样本"}</T>{snapshot.sampleCount ?? 1}
      </Typography>
      <Typography type="body-xs" color="muted" className="mt-1">
        <T>{"预估消耗"}</T>{(snapshot.estimateFen ?? 0) / 100} <T>{"元（按实际用量结算）"}</T>
      </Typography>
      {warnings.length ? (
        <div className="mt-2 rounded-md bg-amber-50 p-2 dark:bg-amber-950/40">
          <Typography type="body-xs" className="text-amber-800 dark:text-amber-200/90">
            <T>{"设计审查提示（批准即视为确认）"}</T>
          </Typography>
          <ul className="mt-1 list-disc pl-4 text-[11px] text-amber-800 dark:text-amber-200/90">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {note ? (
        <Typography type="body-xs" className="mt-2 text-destructive">
          {note}
        </Typography>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => void approve()}
        className="mt-3 w-full rounded-lg bg-emerald-600 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {busy ? CONFIRM_COPY.approving : CONFIRM_COPY.approveButton}
      </button>
    </Card>
  );
}

export function JobsPane({
  tick,
  focusRunId = "",
  onWallet,
  onApproved,
  onRequestRevise,
  plots = [],
}: {
  tick: number;
  focusRunId?: string;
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
          <T>{"任务 / 账单 / 结果"}</T></Typography>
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
                <T>{"冻结"}</T>{(current.bill.frozenFen / 100).toFixed(2)} <T>{"· 实结"}</T>{(current.bill.actualFen / 100).toFixed(2)} ·{" "}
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
                <T>{"修订并再确认"}</T></button>
            )}
            {current.status === "failed" && !needsRevise && (
              <Typography type="body-xs" className="mt-2 text-amber-800 dark:text-amber-200/90">
                <T>{"任务失败。可在左侧对智生说「根据日志修订计划」；修订后仍须确认才会再次预冻结积分。"}</T></Typography>
            )}
            {plotsForJob(current.id, plots).map((f) => (
              <FigureFrame key={f.id} name={f.name} relPath={f.relPath || ""} />
            ))}
            {current.status === "completed" && (
              <a
                className="mt-2 inline-block text-xs text-sky-700 underline dark:text-sky-300"
                href={`/api/jobs/${current.id}/download`}
              >
                <T>{"下载交付包"}</T></a>
            )}
          </Card>
        </div>
      )}
      <ScrollShadow className="min-h-0 flex-1 space-y-3 p-3">
        {focusRunId ? (
          <PendingRunCard runId={focusRunId} tick={tick} onApproved={() => onApproved?.()} />
        ) : null}
        {jobs.length === 0 && !current && !focusRunId ? (
          <EmptyState className="rounded-xl border border-border bg-card py-8 text-center">
            <Typography type="body-sm" color="muted">
              <T>{"暂无任务。在对话里起草分析并批准后，任务会出现在这里。"}</T></Typography>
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
