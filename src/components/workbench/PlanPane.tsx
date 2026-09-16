"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
import { FileUploader } from "@/components/workbench/FileUploader";
import { PipelineCatalog } from "@/components/workbench/PipelineCatalog";
import { getPipeline } from "@/lib/pipelines/catalog";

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

type ListedFile = { id: string; name: string; kind: string; size?: number; uploadMethod?: string };

type Dataset = {
  id: string;
  name: string;
  source: string;
  status: string;
  objects?: { id: string; name: string; uri: string; kind: string; status: string; sizeBytes: string }[];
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
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [pathInput, setPathInput] = useState("");
  const [useDemoData, setUseDemoData] = useState(false);

  async function refresh() {
    const res = await fetch("/api/projects", { headers: authHeaders() });
    const data = await res.json();
    setFiles(data.files || []);
    setDatasets(data.datasets || []);
    const found = (data.plans || []).find((p: Plan) => p.id === planId) || data.plans?.[0];
    setPlan(found || null);
  }

  useEffect(() => {
    void Promise.resolve().then(() => refresh());
  }, [planId]);

  async function registerPath() {
    const path = pathInput.trim();
    if (!path) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/datasets", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ action: "register-path", path }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "登记失败");
        return;
      }
      setNote(`已登记路径 ${data.object?.uri || path}（不上传字节）`);
      setPathInput("");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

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
      setNote(`已提交任务 ${data.job.id}，积分已预冻结。`);
      toast.success("已确认提交，积分已预冻结");
      onSubmitted();
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  let pipe = null as ReturnType<typeof getPipeline> | null;
  try {
    if (plan) pipe = getPipeline(plan.pipelineId);
  } catch {
    pipe = null;
  }

  return (
    <section className="flex min-h-0 flex-col border-r border-slate-800 bg-[#0b1220]">
      <div className="border-b border-slate-800 px-3 py-2 text-xs uppercase tracking-wider text-slate-500">
        项目文件 / 分析计划
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-sm">
        <div className="rounded-xl border border-sky-900/60 bg-sky-950/20 p-3">
          <div className="text-xs font-medium text-sky-300">TB 级数据（最优）</div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
            优先就近计算：在 Server/超算登记绝对路径或 hpc://，不搬原始 FASTQ。必须入平台时用 CLI 直传对象存储。
          </p>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-950/80 p-2 text-[10px] leading-relaxed text-slate-400">
{`npx tsx cli/biogenius.ts login --phone 13800138000 --password demo1234
npx tsx cli/biogenius.ts dataset register-path /data/wgs/R1.fastq.gz
npx tsx cli/biogenius.ts sync ./fastq --dataset <id>`}
          </pre>
          <div className="mt-2 flex gap-2">
            <input
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              placeholder="/data/wgs/sample_R1.fastq.gz"
              className="h-8 flex-1 rounded border border-slate-700 bg-slate-950 px-2 text-xs"
            />
            <button
              type="button"
              disabled={busy || !pathInput.trim()}
              onClick={() => void registerPath()}
              className="h-8 rounded bg-sky-700 px-2 text-xs text-white disabled:opacity-50"
            >
              登记路径
            </button>
          </div>
          <ul className="mt-2 space-y-1 text-[11px] text-slate-400">
            {datasets.map((d) => (
              <li key={d.id} className="rounded border border-slate-800 px-2 py-1">
                <div className="flex justify-between gap-2 text-slate-200">
                  <span>{d.name}</span>
                  <span className="text-slate-500">
                    {d.source} · {d.status}
                  </span>
                </div>
                {(d.objects || []).slice(0, 4).map((o) => (
                  <div key={o.id} className="truncate text-slate-500">
                    {o.kind} · {o.uri}
                  </div>
                ))}
              </li>
            ))}
            {datasets.length === 0 && <li>尚无登记数据集。TB 原始数据请走 CLI / 路径登记。</li>}
          </ul>
        </div>

        <FileUploader files={files} onChanged={refresh} />

        {!plan ? (
          <p className="text-slate-500">选择流程或与智生对话生成计划。未确认不会扣积分。</p>
        ) : (
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3">
            <div className="font-medium text-slate-100">{pipe?.name || plan.pipelineId}</div>
            {pipe && <div className="mt-1 text-xs text-slate-400">{pipe.priceCopy}</div>}
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-400">
              <div>核数 {plan.cpus}</div>
              <div>内存 {plan.memMb} MB</div>
              <div>墙钟 {Math.round(plan.timeSec / 60)} 分钟</div>
              <div>样本 {plan.sampleCount}</div>
            </div>
            <div className="mt-3 text-sky-300">预估冻结 {(plan.estimateFen / 100).toFixed(2)} 积分</div>
            <p className="mt-2 text-xs text-amber-200/80">提交即预冻结积分，完成后多退少补。未上传时不会偷偷用小鼠演示数据。</p>
            <label className="mt-2 flex items-start gap-2 text-xs text-slate-400">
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
              disabled={busy || plan.status === "confirmed" || plan.status === "confirming"}
              onClick={() => void confirm()}
              className="mt-3 w-full rounded-lg bg-emerald-600 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {plan.status === "confirmed" || plan.status === "confirming" ? "已确认提交" : busy ? "提交中…" : "确认并提交"}
            </button>
          </div>
        )}
        {error && <p className="text-sm text-rose-400">{error}</p>}
        {note && <p className="text-sm text-emerald-300">{note}</p>}

        <PipelineCatalog onPick={(id) => void draftPipeline(id)} />
      </div>
    </section>
  );
}
