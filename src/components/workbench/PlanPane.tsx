"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { creditsFromFen } from "@/lib/money";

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

type Pipe = { id: string; name: string; description: string; comingSoon?: boolean };

export function PlanPane({
  planId,
  onSubmitted,
}: {
  planId: string;
  onSubmitted: (jobId: string) => void;
}) {
  const [files, setFiles] = useState<{ id: string; name: string; kind: string }[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [pipelines, setPipelines] = useState<Pipe[]>([]);
  const [comingSoon, setComingSoon] = useState<Pipe[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  async function refresh() {
    const res = await fetch("/api/projects", { headers: authHeaders() });
    const data = await res.json();
    setFiles(data.files || []);
    setPipelines(data.pipelines || []);
    setComingSoon(
      (data.comingSoon || []).map((p: { id: string; name: string; price?: string }) => ({
        id: p.id,
        name: p.name,
        description: p.price || "",
        comingSoon: true,
      })),
    );
    const found = (data.plans || []).find((p: Plan) => p.id === planId) || data.plans?.[0];
    setPlan(found || null);
  }

  useEffect(() => {
    void Promise.resolve().then(() => refresh());
  }, [planId]);

  async function upload(f: File) {
    const fd = new FormData();
    fd.append("file", f);
    const res = await fetch("/api/files", { method: "POST", headers: authHeaders(), body: fd });
    const data = await res.json();
    if (!res.ok) setError(data.error || "上传失败");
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
        return;
      }
      setNote(`已提交任务 ${data.job.id}，积分已预冻结。`);
      onSubmitted(data.job.id);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  const pipeName = pipelines.find((p) => p.id === plan?.pipelineId)?.name || plan?.pipelineId;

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

        <div>
          <div className="mb-2 text-xs text-slate-500">流程目录</div>
          <ul className="space-y-1 text-xs">
            {pipelines.map((p) => (
              <li key={p.id} className="rounded-lg border border-slate-800 px-2 py-1.5 text-slate-200">
                {p.name}
                <div className="text-[11px] text-slate-500">{p.description}</div>
              </li>
            ))}
            {comingSoon.map((p) => (
              <li key={p.id} className="rounded-lg border border-slate-900 px-2 py-1.5 text-slate-500">
                {p.name} · 即将上线
              </li>
            ))}
          </ul>
        </div>

        {!plan ? (
          <p className="text-slate-500">先和智生对话生成计划。未确认不会扣费。</p>
        ) : (
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3">
            <div className="font-medium text-slate-100">{pipeName}</div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-400">
              <div>核数 {plan.cpus}</div>
              <div>内存 {plan.memMb} MB</div>
              <div>墙钟 {Math.round(plan.timeSec / 60)} 分钟</div>
              <div>样本 {plan.sampleCount}</div>
            </div>
            <div className="mt-3 text-sky-300">预估冻结 {creditsFromFen(plan.estimateFen)} 积分</div>
            <p className="mt-2 text-xs text-amber-200/80">
              人源 WGS/WES 需人类遗传资源合规，平台暂不承接。提交即预冻结，完成后多退少补。
            </p>
            <button
              type="button"
              disabled={busy || plan.status === "confirmed"}
              onClick={() => void confirm()}
              className="mt-3 w-full rounded-lg bg-emerald-600 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {plan.status === "confirmed" ? "已确认提交" : busy ? "提交中…" : "确认并提交"}
            </button>
          </div>
        )}
        {error && <p className="text-sm text-rose-400">{error}</p>}
        {note && <p className="text-sm text-emerald-300">{note}</p>}
      </div>
    </section>
  );
}
