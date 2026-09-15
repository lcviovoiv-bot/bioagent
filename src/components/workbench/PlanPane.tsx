"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
import { PipelineCatalog } from "@/components/workbench/PipelineCatalog";
import {
  getPipeline,
  HUMAN_WGS_MESSAGE,
  isHumanGeneticBlocked,
  tianheBadgeLabel,
} from "@/lib/pipelines/catalog";

type Plan = {
  id: string;
  pipelineId: string;
  status: string;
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
  const [files, setFiles] = useState<{ id: string; name: string; kind: string }[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  async function refresh() {
    const res = await fetch("/api/projects", { headers: authHeaders() });
    const data = await res.json();
    setFiles(data.files || []);
    const found = (data.plans || []).find((p: Plan) => p.id === planId) || data.plans?.[0];
    setPlan(found || null);
  }

  useEffect(() => {
    refresh();
  }, [planId]);

  async function upload(f: File) {
    const fd = new FormData();
    fd.append("file", f);
    const res = await fetch("/api/files", { method: "POST", headers: authHeaders(), body: fd });
    const data = await res.json();
    if (!res.ok) setError(data.error || "上传失败");
    await refresh();
  }

  async function draftPipeline(pipelineId: string) {
    setError("");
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
    toast.success("已起草分析计划，确认后才会扣费");
    await refresh();
  }

  async function confirm() {
    if (!plan) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/plans/${plan.id}/confirm`, { method: "POST", headers: authHeaders() });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "提交失败");
        toast.error(data.error || "提交失败");
        return;
      }
      setNote(`已提交任务 ${data.job.id}，积分已预冻结。`);
      toast.success("已确认提交，积分已预冻结");
      onSubmitted();
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  let pipe = null as ReturnType<typeof getPipeline> | null;
  let params: Record<string, unknown> = {};
  try {
    if (plan) {
      pipe = getPipeline(plan.pipelineId);
      params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
    }
  } catch {
    pipe = null;
  }
  const blocked = plan ? isHumanGeneticBlocked(plan.pipelineId, params) : false;

  return (
    <section className="flex min-h-0 flex-col border-r border-slate-800 bg-[#0b1220]">
      <div className="border-b border-slate-800 px-3 py-2 text-xs uppercase tracking-wider text-slate-500">
        项目文件 / 分析计划
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-sm">
        <div>
          <div className="mb-2 text-xs text-slate-500">上传 counts.tsv / metadata.tsv（≤50MB）</div>
          <input
            type="file"
            className="block w-full text-xs text-slate-400"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
          <ul className="mt-2 space-y-1 text-xs text-slate-400">
            {files.map((f) => (
              <li key={f.id}>
                {f.kind} · {f.name}
              </li>
            ))}
            {files.length === 0 && <li>尚未上传，确认任务时将使用演示小鼠 counts。</li>}
          </ul>
        </div>

        <PipelineCatalog onPick={(id) => void draftPipeline(id)} />

        {!plan ? (
          <p className="text-slate-500">选择流程或与智生对话生成计划。未确认不会扣费。</p>
        ) : (
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="font-medium text-slate-100">{pipe?.name || plan.pipelineId}</div>
              {pipe && (
                <span className="shrink-0 rounded-full border border-slate-700 px-2 py-0.5 text-[10px] text-slate-300">
                  {tianheBadgeLabel(pipe.requiresTianhe)}
                </span>
              )}
            </div>
            {pipe && <div className="mt-1 text-xs text-slate-400">{pipe.priceCopy}</div>}
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-400">
              <div>核数 {plan.cpus}</div>
              <div>内存 {plan.memMb} MB</div>
              <div>墙钟 {Math.round(plan.timeSec / 60)} 分钟</div>
              <div>样本 {plan.sampleCount}</div>
            </div>
            <div className="mt-3 text-sky-300">预估冻结 {(plan.estimateFen / 100).toFixed(2)} 积分</div>
            {pipe?.requiresTianhe === "tianhe" && (
              <p className="mt-2 text-xs text-slate-400">天河依赖：本期以本地/模拟占位交付，yhbatch 模板已预留。</p>
            )}
            <p className="mt-2 text-xs text-amber-200/80">{blocked ? HUMAN_WGS_MESSAGE : "提交即预冻结，完成后多退少补。"}</p>
            <button
              type="button"
              disabled={busy || plan.status === "confirmed" || blocked}
              onClick={() => void confirm()}
              className="mt-3 w-full rounded-lg bg-emerald-600 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {plan.status === "confirmed"
                ? "已确认提交"
                : blocked
                  ? "合规未开放"
                  : busy
                    ? "提交中…"
                    : "确认并提交"}
            </button>
          </div>
        )}
        {error && <p className="text-sm text-rose-400">{error}</p>}
        {note && <p className="text-sm text-emerald-300">{note}</p>}
      </div>
    </section>
  );
}
