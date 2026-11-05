"use client";

import { useEffect, useState } from "react";
import { Button, Card, Chip, EmptyState, Input, ScrollShadow, Typography } from "./native-ui";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
import { FileUploader, type ListedFile } from "@/components/workbench/FileUploader";
import { PipelineCatalog } from "@/components/workbench/PipelineCatalog";
import { getPipeline } from "@/lib/pipelines/catalog";
import { CONFIRM_COPY, PLAN_STATUS } from "@/lib/plan/status";
/** Pipelines whose bundled demo data cannot complete (mirrors the server's fail-fast list). */
const DEMO_UNSUITABLE_PIPELINES = new Set<string>();
import { readPlanSummary } from "@/lib/plan/summary";
import { PlanSummaryList } from "@/components/workbench/PlanSummaryList";
import { WorkflowPipeline } from "@/components/workbench/WorkflowPipeline";
import {
  parseWorkflowMeta,
  usesStepOrchestration,
  type WorkflowStage,
} from "@/lib/workflow/stages";

type Plan = {
  id: string;
  pipelineId: string;
  status: string;
  workflowStage?: string;
  cpus: number;
  memMb: number;
  timeSec: number;
  sampleCount: number;
  estimateFen: number;
  paramsJson: string;
};

export function PlanPane({
  planId,
  planRefresh = 0,
  onSubmitted,
  onDrafted,
  onRequestRevise,
}: {
  planId: string;
  /** Bumped when chat lock or task-card approve changes plan status without changing the id. */
  planRefresh?: number;
  onSubmitted: () => void;
  onDrafted: (id: string) => void;
  onRequestRevise?: () => void;
}) {
  const [files, setFiles] = useState<ListedFile[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [useDemoData, setUseDemoData] = useState(false);
  const [bindingNote, setBindingNote] = useState("");
  const [rebindFileId, setRebindFileId] = useState("");
  const [jobMetaSteps, setJobMetaSteps] = useState<ReturnType<typeof parseWorkflowMeta>["steps"]>();

  async function refresh() {
    const res = await fetch("/api/projects", { headers: authHeaders() });
    let data: {
      files?: ListedFile[];
      plans?: Plan[];
      error?: string;
      inputBindingNotices?: Record<string, string>;
    } = {};
    try {
      const raw = await res.text();
      data = raw ? (JSON.parse(raw) as typeof data) : {};
    } catch {
      toast.error("Failed to load project (invalid JSON)");
      return;
    }
    if (!res.ok) {
      toast.error(data.error || `Failed to load project (${res.status})`);
      return;
    }
    setFiles(data.files || []);
    const notices = (data.inputBindingNotices || {}) as Record<string, string>;
    const found = (data.plans || []).find((p: Plan) => p.id === planId) || data.plans?.[0];
    if (found?.id && notices[found.id]) setBindingNote(notices[found.id]);
    if (found) setPlan(found);
    else if (!planId) setPlan(null);

    if (found?.id) {
      try {
        const jobsRes = await fetch("/api/jobs", { headers: authHeaders() });
        const jobsData = await jobsRes.json();
        const linked = (jobsData.jobs || []).find(
          (j: { planId?: string; plan?: { id?: string }; workflowMetaJson?: string }) =>
            j.planId === found.id || j.plan?.id === found.id,
        );
        if (linked?.workflowMetaJson) {
          setJobMetaSteps(parseWorkflowMeta(linked.workflowMetaJson).steps);
        } else if (linked?.id) {
          const one = await fetch(`/api/jobs/${linked.id}`, { headers: authHeaders() }).then((r) => r.json());
          setJobMetaSteps(parseWorkflowMeta(one.job?.workflowMetaJson).steps);
        } else {
          setJobMetaSteps(undefined);
        }
      } catch {
        setJobMetaSteps(undefined);
      }
    }
  }

  useEffect(() => {
    void Promise.resolve().then(() => refresh());
  }, [planId, planRefresh]);

  async function draftPipeline(pipelineId: string) {
    setError("");
    setNote("");
    const res = await fetch("/api/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ pipelineId }),
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = data.error || "无法起草计划";
      setError(msg);
      toast.error(msg);
      return;
    }
    setPlan(data.plan as Plan);
    onDrafted(data.plan.id);
    toast.success("已起草分析计划，确认后才会扣积分");
  }

  async function confirm() {
    if (!plan) return;
    setBusy(true);
    setError("");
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
        const message = data.error || "提交失败";
        setError(message);
        if (data.code === "stale_input_binding" || /演示数据|重新选择/.test(message)) setBindingNote(message);
        toast.error(message);
        return;
      }
      const target = String(data.computeTarget || data.job?.adapter || "");
      const where =
        target === "tianhe-yh" || target === "hpc-agent"
          ? "已提交天河。"
          : target === "agent-runtime"
            ? data.run?.status === "completed" ? "该 A1 运行已完成，本次没有重复启动。" : data.run?.status === "running" ? "官方 A1 正在执行，请在“科研运行”查看状态。" : "官方 A1 已排队，请在“科研运行”查看状态；排队不表示执行完成。"
          : target === "biogenius"
            ? "已进入分析网关逐步编排。"
            : "";
      const approvedDetail = target === "agent-runtime" ? "BioAgent A1 运行状态已确认。" : CONFIRM_COPY.approvedDetail;
      setNote(`${approvedDetail} ${where} 任务 ${data.job.id}`.trim());
      toast.success(`${approvedDetail} ${where}`.trim());
      onSubmitted();
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  let pipe = null as ReturnType<typeof getPipeline> | null;
  let chainMeta: {
    taskWorkflow?: string;
    planMode?: boolean;
    chainGroups?: string[];
    chainStepsByGroup?: Record<string, { label: string; sku?: string; group?: string }[]>;
    chainSteps?: { label?: string; sku?: string }[];
    // Gateway/LLM plans (biogenius-v1, tme-immune-v1): the agent gateway's
    // PLAN steps stored verbatim in paramsJson.
    plan?: { goal?: string; plan?: { step_number?: number; description?: string; tools?: string }[] };
  } = {};
  try {
    if (plan) {
      pipe = getPipeline(plan.pipelineId);
      chainMeta = JSON.parse(plan.paramsJson || "{}") as typeof chainMeta;
    }
  } catch {
    pipe = null;
  }

  const orchestration = plan
    ? usesStepOrchestration(plan.pipelineId) || Boolean(chainMeta.chainSteps?.length)
    : false;
  const biomniTask = chainMeta.taskWorkflow === "biomni";
  const planMode = chainMeta.planMode === true;
  const summary = plan ? readPlanSummary(plan) : null;
  const awaitingLock = plan?.status === PLAN_STATUS.draft;
  const readyToApprove = plan?.status === PLAN_STATUS.locked;
  return (
    <section className="flex min-h-0 flex-col border-r border-border bg-muted/40 text-foreground">
      <div className="border-b border-border px-3 py-2">
        <Typography type="body-xs" color="muted" className="uppercase tracking-wider">
          项目文件 / 分析计划
        </Typography>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-sm">
        <FileUploader files={files} onChanged={refresh} />

        {!plan ? (
          <Typography.Paragraph size="sm" color="muted">
            选择流程或与智生对话生成计划。未确认不会扣积分。
          </Typography.Paragraph>
        ) : (
          <div className="rounded-xl border border-border bg-card p-3">
            <Typography.Heading level={4} weight="medium">
              {pipe?.name || "分析计划"}
            </Typography.Heading>
            {pipe && (
              <Typography type="body-xs" color="muted" className="mt-1">
                {pipe.priceCopy}
              </Typography>
            )}
            {!biomniTask ? <div className="mt-3">
              <WorkflowPipeline
                current={(plan.workflowStage || "plan") as WorkflowStage}
                compact={!orchestration}
                steps={orchestration ? jobMetaSteps : undefined}
                onRevise={
                  plan.workflowStage === "revise_draft"
                    ? () => {
                        onRequestRevise?.();
                        toast.message("已触发修订", {
                          description: "智生将根据失败日志起草修订计划；仍须确认才预冻结。",
                        });
                      }
                    : undefined
                }
              />
            </div> : null}
            {summary ? <PlanSummaryList summary={summary} /> : null}
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Typography type="body-xs" color="muted">
                核数 {plan.cpus}
              </Typography>
              <Typography type="body-xs" color="muted">
                内存 {plan.memMb} MB
              </Typography>
              <Typography type="body-xs" color="muted">
                预计时长 {Math.round(plan.timeSec / 60)} 分钟
              </Typography>
              <Typography type="body-xs" color="muted">
                样本 {plan.sampleCount}
              </Typography>
            </div>
            {!biomniTask ? <Typography type="body-xs" className="mt-2 text-amber-800">
              {readyToApprove ? CONFIRM_COPY.lockedHint : CONFIRM_COPY.draftHint}{" "}
              批准即预冻结积分，完成后多退少补。未勾选演示数据时，不会自动用小鼠数据。
            </Typography> : (
              <Typography type="body-xs" className="mt-2 text-sky-800 dark:text-sky-200">
                {planMode
                  ? "先规划模式：计划已准备好供你检查，任务尚未按默认流程启动。"
                  : "此计划由 BioAgent 任务流程管理；实际状态与启动结果请查看对话中的任务卡。"}
              </Typography>
            )}
            {!biomniTask ? <>
            <label className="mt-2 flex items-start gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={useDemoData}
                onChange={(e) => setUseDemoData(e.target.checked)}
                disabled={DEMO_UNSUITABLE_PIPELINES.has(plan.pipelineId)}
              />
              <span>
                {DEMO_UNSUITABLE_PIPELINES.has(plan.pipelineId)
                  ? "本流程不支持演示数据，请上传真实数据后再批准。"
                  : "未上传文件时，使用内置演示数据（FASTQ 流程为质粒模拟双端读段，会在日志里标明）"}
              </span>
            </label>
            {bindingNote ? (
              <div className="mt-2 space-y-2">
                <Typography type="body-xs" className="text-amber-800">
                  {bindingNote}
                </Typography>
                {files.length ? (
                  <label className="block text-xs text-muted-foreground">
                    改用本项目文件
                    <select
                      className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
                      value={rebindFileId}
                      onChange={(e) => setRebindFileId(e.target.value)}
                    >
                      <option value="">不更换（使用修复后的绑定，或勾选演示数据）</option>
                      {files.map((file) => (
                        <option key={file.id} value={file.id}>
                          {file.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
            ) : null}
            {plan.workflowStage === "revise_draft" && (
              <button
                type="button"
                onClick={() => {
                  onRequestRevise?.();
                  toast.message("修订并再确认", { description: "先让智生根据日志改稿，再点下方重新批准。" });
                }}
                className="mt-3 w-full rounded-lg border border-amber-500 bg-amber-50 py-2 text-sm font-medium text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"
              >
                修订并再确认
              </button>
            )}
            <button
              type="button"
              disabled={busy || !readyToApprove}
              onClick={() => void confirm()}
              className="mt-3 w-full rounded-lg bg-emerald-600 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {readyToApprove
                ? busy
                  ? CONFIRM_COPY.approving
                  : CONFIRM_COPY.approveButton
                : awaitingLock
                  ? CONFIRM_COPY.lockFirst
                  : CONFIRM_COPY.approved}
            </button>
            </> : null}
          </div>
        )}
        {error && (
          <Typography type="body-sm" className="text-rose-600">
            {error}
          </Typography>
        )}
        {note && (
          <Typography type="body-sm" className="text-emerald-700">
            {note}
          </Typography>
        )}

        <PipelineCatalog onPick={(id) => void draftPipeline(id)} />
      </div>
    </section>
  );
}
