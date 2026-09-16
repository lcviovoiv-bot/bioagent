"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
import { FileUploader, type ListedFile } from "@/components/workbench/FileUploader";
import { PipelineCatalog } from "@/components/workbench/PipelineCatalog";
import { getPipeline, pipelineMaturity } from "@/lib/pipelines/catalog";
import { formalUseLabel, formalUseOfSku } from "@/lib/pipelines/formal-use";
import { CONFIRM_COPY, PLAN_STATUS } from "@/lib/plan/status";
import { WorkflowPipeline } from "@/components/workbench/WorkflowPipeline";
import type { WorkflowStage } from "@/lib/workflow/stages";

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
}: {
  planId: string;
  onSubmitted: () => void;
  onDrafted: (id: string) => void;
}) {
  const [files, setFiles] = useState<ListedFile[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [useDemoData, setUseDemoData] = useState(false);

  async function refresh() {
    const res = await fetch("/api/projects", { headers: authHeaders() });
    const data = await res.json();
    setFiles(data.files || []);
    const found = (data.plans || []).find((p: Plan) => p.id === planId) || data.plans?.[0];
    setPlan(found || null);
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

  return (
    <section className="flex min-h-0 flex-col border-r border-border bg-muted/40 text-foreground">
      <div className="border-b border-border px-3 py-2 text-xs uppercase tracking-wider text-muted-foreground">
        项目文件 / 分析计划
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-sm">
        <FileUploader files={files} onChanged={refresh} />

        {!plan ? (
          <p className="text-muted-foreground">选择流程或与智生对话生成计划。未确认不会扣积分。</p>
        ) : (
          <div className="rounded-xl border border-border bg-card p-3">
            <div className="font-medium text-foreground">{pipe?.name || plan.pipelineId}</div>
            {pipe && <div className="mt-1 text-xs text-muted-foreground">{pipe.priceCopy}</div>}
            <div className="mt-3">
              <WorkflowPipeline current={(plan.workflowStage || "plan") as WorkflowStage} compact />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
              <div>核数 {plan.cpus}</div>
              <div>内存 {plan.memMb} MB</div>
              <div>墙钟 {Math.round(plan.timeSec / 60)} 分钟</div>
              <div>样本 {plan.sampleCount}</div>
            </div>
            {(maturity || formal) && (
              <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                {maturity ? (
                  <span className="rounded border border-border px-1.5 py-0.5">成熟度：{maturity}</span>
                ) : null}
                {formal ? (
                  <span className="rounded border border-border px-1.5 py-0.5">
                    就绪：{formalUseLabel(formal)} ({formal})
                  </span>
                ) : null}
              </div>
            )}
            {(chainMeta.gpuHint || chainMeta.externalDepBadges) && (
              <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                {chainMeta.gpuHint ? <span>GPU：{chainMeta.gpuHint}</span> : null}
                {chainMeta.externalDepBadges ? (
                  <span>外部依赖：{chainMeta.externalDepBadges}</span>
                ) : null}
              </div>
            )}
            {chainMeta.externalDepNote ? (
              <p className="mt-1 text-[10px] text-amber-800">{chainMeta.externalDepNote}</p>
            ) : null}
            {chainMeta.upstreamBioskills?.length ? (
              <p className="mt-1 text-[10px] text-muted-foreground">
                BioSkills 知识索引（非独立 runner）：
                {chainMeta.upstreamBioskills.map((s) => s.name).join("、")}
                → 执行走 {plan.pipelineId}
              </p>
            ) : null}
            {chainMeta.chainGroups?.length ? (
              <div className="mt-3 space-y-2 rounded-lg border border-border bg-muted/30 p-2 text-xs">
                <div className="font-medium text-foreground">多 Skill 链分组</div>
                {chainMeta.parentSku && chainMeta.delegateSku ? (
                  <div className="text-muted-foreground">
                    层级：{chainMeta.parentSku} → {chainMeta.delegateSku}
                  </div>
                ) : null}
                {chainMeta.chainGroups.map((g) => {
                  const steps = chainMeta.chainStepsByGroup?.[g] || [];
                  return (
                    <div key={g}>
                      <div className="text-[11px] font-medium text-sky-700">{g}</div>
                      <ul className="mt-0.5 list-inside list-decimal text-[11px] text-muted-foreground">
                        {steps.map((s, i) => (
                          <li key={`${g}-${i}`}>
                            {s.label} · {s.sku}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
                {chainMeta.gatewayDelegateNote ? (
                  <p className="text-[10px] text-amber-800">{chainMeta.gatewayDelegateNote}</p>
                ) : null}
              </div>
            ) : null}
            <div className="mt-3 text-sky-700">预估冻结 {(plan.estimateFen / 100).toFixed(2)} 积分</div>
            <p className="mt-2 text-xs text-amber-800">
              {CONFIRM_COPY.draftHint} 批准即预冻结积分，完成后多退少补。未勾选演示数据时，不会自动用小鼠数据。
            </p>
            <label className="mt-2 flex items-start gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={useDemoData}
                onChange={(e) => setUseDemoData(e.target.checked)}
              />
              <span>未上传文件时，使用小鼠演示数据（会在日志里标明）</span>
            </label>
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
        {error && <p className="text-sm text-rose-600">{error}</p>}
        {note && <p className="text-sm text-emerald-700">{note}</p>}

        <PipelineCatalog onPick={(id) => void draftPipeline(id)} />
      </div>
    </section>
  );
}
