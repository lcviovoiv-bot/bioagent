"use client";

import { useEffect, useState } from "react";
import { Typography } from "@heroui/react";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
import { FileUploader, type ListedFile } from "@/components/workbench/FileUploader";
import { PipelineCatalog } from "@/components/workbench/PipelineCatalog";
import { getPipeline, PIPELINE_PARENT_HUB, pipelineMaturity } from "@/lib/pipelines/catalog";
import { formalUseLabel, formalUseOfSku } from "@/lib/pipelines/formal-use";
import { CONFIRM_COPY, PLAN_STATUS } from "@/lib/plan/status";
import { WorkflowPipeline } from "@/components/workbench/WorkflowPipeline";
import {
  parseWorkflowMeta,
  usesStepOrchestration,
  type WorkflowStage,
} from "@/lib/workflow/stages";
import type { WorkbenchMode } from "@/lib/workbench/mode";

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
  mode,
  onSubmitted,
  onDrafted,
  onRequestRevise,
}: {
  planId: string;
  mode: WorkbenchMode;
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
    chainStepsByGroup?: Record<string, { label: string; sku: string; group?: string }[]>;
    chainSteps?: { label?: string; sku?: string }[];
    parentSku?: string;
    delegateSku?: string;
    gatewayDelegateNote?: string;
    gpuHint?: string;
    externalDepBadges?: string;
    externalDepNote?: string;
    formalUse?: string;
    maturity?: string;
    upstreamBioskills?: { id: string; name: string; role?: string; executable?: boolean }[];
  } = {};
  try {
    if (plan) {
      pipe = getPipeline(plan.pipelineId);
      chainMeta = JSON.parse(plan.paramsJson || "{}") as typeof chainMeta;
    }
  } catch {
    pipe = null;
  }

  const maturity = plan ? pipelineMaturity(plan.pipelineId) : null;
  const formal = plan ? formalUseOfSku(plan.pipelineId) : null;
  const orchestration = plan ? usesStepOrchestration(plan.pipelineId) || Boolean(chainMeta.chainSteps?.length) : false;
  const parentFromHub = plan ? PIPELINE_PARENT_HUB[plan.pipelineId] : undefined;
  const parentSku = chainMeta.parentSku || parentFromHub;
  const delegateSku =
    chainMeta.delegateSku || (parentFromHub ? plan?.pipelineId : undefined);
  const showCatalog = mode !== "explore";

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
            {mode === "explore"
              ? "探索模式不会默认起草冻结作业。在对话中升级为草案，或切换到目录/编排后再确认。"
              : "选择流程或与智生对话生成计划。未确认不会扣积分。"}
          </Typography.Paragraph>
        ) : (
          <div className="rounded-xl border border-border bg-card p-3">
            <Typography.Heading level={4} weight="medium">
              {pipe?.name || plan.pipelineId}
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
            {(parentSku || delegateSku) && (
              <div className="mt-2 rounded-md border border-border bg-muted/30 px-2 py-1.5">
                <Typography type="body-xs" color="muted">
                  <Typography type="body-xs" weight="medium" className="text-foreground">
                    Hub 层级
                  </Typography>
                  {": "}
                  {parentSku || "—"}
                  {delegateSku ? ` → ${delegateSku}` : ""}
                  {plan.pipelineId === "spatial-agent-v1" && !delegateSku
                    ? "（伞 hub；Visium/Xenium 专精委派 st-agent-v1）"
                    : null}
                </Typography>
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
                墙钟 {Math.round(plan.timeSec / 60)} 分钟
              </Typography>
              <Typography type="body-xs" color="muted">
                样本 {plan.sampleCount}
              </Typography>
            </div>
            {(maturity || formal) && (
              <div className="mt-2 flex flex-wrap gap-2">
                {maturity ? (
                  <Typography
                    type="body-xs"
                    color="muted"
                    className="rounded border border-border px-1.5 py-0.5"
                  >
                    成熟度：{maturity}
                  </Typography>
                ) : null}
                {formal ? (
                  <Typography
                    type="body-xs"
                    color="muted"
                    className="rounded border border-border px-1.5 py-0.5"
                  >
                    就绪：{formalUseLabel(formal)} ({formal})
                  </Typography>
                ) : null}
              </div>
            )}
            {(chainMeta.gpuHint || chainMeta.externalDepBadges) && (
              <div className="mt-2 flex flex-wrap gap-2">
                {chainMeta.gpuHint ? (
                  <Typography type="body-xs" color="muted">
                    GPU：{chainMeta.gpuHint}
                  </Typography>
                ) : null}
                {chainMeta.externalDepBadges ? (
                  <Typography type="body-xs" color="muted">
                    外部依赖：{chainMeta.externalDepBadges}
                  </Typography>
                ) : null}
              </div>
            )}
            {chainMeta.externalDepNote ? (
              <Typography type="body-xs" className="mt-1 text-amber-800">
                {chainMeta.externalDepNote}
              </Typography>
            ) : null}
            {chainMeta.upstreamBioskills?.length ? (
              <Typography type="body-xs" color="muted" className="mt-1">
                BioSkills 知识索引（非独立 runner）：
                {chainMeta.upstreamBioskills.map((s) => s.name).join("、")}
                → 执行走 {plan.pipelineId}
              </Typography>
            ) : null}
            {chainMeta.chainGroups?.length ? (
              <div className="mt-3 space-y-2 rounded-lg border border-border bg-muted/30 p-2">
                <Typography type="body-xs" weight="medium">
                  多 Skill 链分组
                </Typography>
                {parentSku && delegateSku ? (
                  <Typography type="body-xs" color="muted">
                    层级：{parentSku} → {delegateSku}
                  </Typography>
                ) : null}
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
                              {s.label} · <Typography.Code>{s.sku}</Typography.Code>
                            </Typography>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
                {chainMeta.gatewayDelegateNote ? (
                  <Typography type="body-xs" className="text-amber-800">
                    {chainMeta.gatewayDelegateNote}
                  </Typography>
                ) : null}
              </div>
            ) : chainMeta.gatewayDelegateNote ? (
              <Typography type="body-xs" className="mt-2 text-amber-800">
                {chainMeta.gatewayDelegateNote}
              </Typography>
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

        {showCatalog ? (
          <PipelineCatalog onPick={(id) => void draftPipeline(id)} />
        ) : (
          <Typography type="body-xs" color="muted">
            探索模式隐藏目录点选；切换到「目录」可短路径起草。
          </Typography>
        )}
      </div>
    </section>
  );
}
