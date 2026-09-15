"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";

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

export function PlanPane({ planId, onSubmitted }: { planId: string; onSubmitted: () => void }) {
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
      onSubmitted();
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex min-h-0 flex-col border-r border-border bg-background">
      <div className="border-b border-border px-3 py-2 text-xs uppercase tracking-wider text-muted-foreground">
        项目文件 / 分析计划
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-sm">
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="mb-2 text-xs text-muted-foreground">上传 counts.tsv / metadata.tsv（≤50MB）</div>
          <label className="flex cursor-pointer flex-col gap-2 rounded-lg border border-dashed border-border bg-background px-3 py-3 hover:border-sky-400 dark:hover:border-sky-500">
            <span className="text-sm font-medium text-foreground">选择文件</span>
            <span className="text-xs text-muted-foreground">支持 counts.tsv / metadata.tsv</span>
            <input
              type="file"
              className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-secondary-foreground"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
              }}
            />
          </label>
          <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
            {files.map((f) => (
              <li key={f.id}>
                {f.kind} · {f.name}
              </li>
            ))}
            {files.length === 0 && <li>尚未上传，确认任务时将使用演示小鼠 counts。</li>}
          </ul>
        </div>

        {!plan ? (
          <p className="text-muted-foreground">先和智生对话生成计划。未确认不会扣费。</p>
        ) : (
          <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
            <div className="font-medium text-foreground">{plan.pipelineId}</div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
              <div>核数 {plan.cpus}</div>
              <div>内存 {plan.memMb} MB</div>
              <div>墙钟 {Math.round(plan.timeSec / 60)} 分钟</div>
              <div>样本 {plan.sampleCount}</div>
            </div>
            <div className="mt-3 text-sky-700 dark:text-sky-300">
              预估冻结 {(plan.estimateFen / 100).toFixed(2)} 积分
            </div>
            <p className="mt-2 text-xs text-amber-800 dark:text-amber-200/80">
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
        {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        {note && <p className="text-sm text-emerald-700 dark:text-emerald-300">{note}</p>}
      </div>
    </section>
  );
}
