"use client";

import { useEffect, useState } from "react";
import { Typography } from "@heroui/react";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
import { FileUploader, type ListedFile } from "@/components/workbench/FileUploader";
import { PipelineCatalog } from "@/components/workbench/PipelineCatalog";
import { getPipeline } from "@/lib/pipelines/catalog";
import { CONFIRM_COPY, PLAN_STATUS } from "@/lib/plan/status";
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
  onSubmitted,
  onDrafted,
  onRequestRevise,
}: {
  planId: string;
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
  const [jobMetaSteps, setJobMetaSteps] = useState<ReturnType<typeof parseWorkflowMeta>["steps"]>();

  async function refresh() {
    const res = await fetch("/api/projects", { headers: authHeaders() });
    const data = await res.json();
    setFiles(data.files || []);
    const found = (data.plans || []).find((p: Plan) => p.id === planId) || data.plans?.[0];
    setPlan(found || null);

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
  }, [planId]);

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
        body: JSON.stringify({ useDemoData }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "提交失败");
        toast.error(data.error || "提交失败");
        return;
      }
      setNote(`${CONFIRM_COPY.approvedDetail} 任务 ${data.job.id}`);
      toast.success(CONFIRM_COPY.approvedDetail);
      onSubmitted();
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  let pipe = null as ReturnType<typeof getPipeline> | null;
  let chainMeta: {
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
  const gatewaySteps = chainMeta.plan?.plan ?? [];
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
            <div className="mt-3">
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
            </div>
            {gatewaySteps.length > 0 && (
              <div className="mt-3 space-y-2 rounded-lg border border-border bg-muted/30 p-2">
                <Typography type="body-xs" weight="medium">
                  分析步骤
                </Typography>
                <ol className="list-inside list-decimal space-y-1">
                  {gatewaySteps.map((s, i) => (
                    <li key={s.step_number ?? i}>
                      <Typography type="body-xs" color="muted">
                        {s.description || `步骤 ${s.step_number ?? i + 1}`}
                      </Typography>
                      {s.tools ? (
                        <Typography type="body-xs" color="muted" className="text-[10px] opacity-75">
                          {s.tools}
                        </Typography>
                      ) : null}
                    </li>
                  ))}
                </ol>
              </div>
            )}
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
            {chainMeta.chainGroups?.length ? (
              <div className="mt-3 space-y-2 rounded-lg border border-border bg-muted/30 p-2">
                <Typography type="body-xs" weight="medium">
                  分析步骤
                </Typography>
                {chainMeta.chainGroups.map((g) => {
                  const steps = chainMeta.chainStepsByGroup?.[g] || [];
                  return (
                    <div key={g}>
                      <Typography type="body-xs" weight="medium" className="text-sky-700">
                        {g}
                      </Typography>
                      <ul className="mt-0.5 list-inside list-decimal">
                        {steps.map((s, i) => (
                          <li key={`${g}-${i}`}>
                            <Typography type="body-xs" color="muted">
                              {s.label}
                            </Typography>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            ) : null}
            <Typography type="body-sm" className="mt-3 text-sky-700">
              预估冻结 {(plan.estimateFen / 100).toFixed(2)} 积分
            </Typography>
            <Typography type="body-xs" className="mt-2 text-amber-800">
              {CONFIRM_COPY.draftHint} 批准即预冻结积分，完成后多退少补。未勾选演示数据时，不会自动用小鼠数据。
            </Typography>
            <label className="mt-2 flex items-start gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={useDemoData}
                onChange={(e) => setUseDemoData(e.target.checked)}
              />
              <span>未上传文件时，使用小鼠演示数据（会在日志里标明）</span>
            </label>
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
              disabled={
                busy ||
                plan.status === PLAN_STATUS.confirmed ||
                plan.status === PLAN_STATUS.confirming ||
                plan.status === PLAN_STATUS.planning
              }
              onClick={() => void confirm()}
              className="mt-3 w-full rounded-lg bg-emerald-600 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {plan.status === PLAN_STATUS.confirmed ||
              plan.status === PLAN_STATUS.confirming ||
              plan.status === PLAN_STATUS.planning
                ? CONFIRM_COPY.approved
                : busy
                  ? CONFIRM_COPY.approving
                  : plan.workflowStage === "revise_draft"
                    ? "重新批准并预冻结"
                    : CONFIRM_COPY.approveButton}
            </button>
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
