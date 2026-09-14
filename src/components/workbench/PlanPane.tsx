"use client";

import { useEffect, useRef, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { creditsFromFen } from "@/lib/money";

const SMALL_FILE_ACCEPT = ".tsv,.csv,.txt,.svg,.png,.jpg,.jpeg,.json";
const SMALL_FILE_EXTS = new Set([".tsv", ".csv", ".txt", ".svg", ".png", ".jpg", ".jpeg", ".json"]);

function isAllowedSmallFile(name: string) {
  const i = name.lastIndexOf(".");
  if (i < 0) return false;
  return SMALL_FILE_EXTS.has(name.slice(i).toLowerCase());
}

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
}: {
  planId: string;
  onSubmitted: (jobId: string) => void;
}) {
  const [files, setFiles] = useState<{ id: string; name: string; kind: string }[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [pipelines, setPipelines] = useState<Pipe[]>([]);
  const [comingSoon, setComingSoon] = useState<Pipe[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [pathInput, setPathInput] = useState("");
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [qaText, setQaText] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  async function refresh() {
    const res = await fetch("/api/projects", { headers: authHeaders() });
    const data = await res.json();
    setFiles(data.files || []);
    setDatasets(data.datasets || []);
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

  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    el.setAttribute("webkitdirectory", "");
    el.setAttribute("directory", "");
  }, []);

  async function runInspect() {
    const res = await fetch("/api/files/inspect", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ llm: true }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "数据体检失败");
      return;
    }
    setQaText(data.assistant || data.report?.headline || "体检完成");
    const errors = (data.report?.profiles || []).flatMap(
      (p: { issues?: { level: string; message: string }[] }) =>
        (p.issues || []).filter((i) => i.level === "error" || i.level === "warn").map((i) => i.message),
    );
    const cross = (data.report?.crossIssues || [])
      .filter((i: { level: string }) => i.level !== "info")
      .map((i: { message: string }) => i.message);
    const msgs = [...errors, ...cross];
    if (msgs.length) setError(msgs.slice(0, 4).join("；"));
    else setError("");
  }

  async function uploadMany(list: FileList | File[]) {
    const filesToUpload = Array.from(list).filter(
      (f) => f.size > 0 && !f.name.startsWith(".") && isAllowedSmallFile(f.name),
    );
    if (!filesToUpload.length) {
      setError("未选中可上传文件（仅 tsv/csv/txt/图片/json，且 ≤50MB）");
      return;
    }
    setUploading(true);
    setError("");
    const failed: string[] = [];
    const profiles: string[] = [];
    let ok = 0;
    try {
      for (const f of filesToUpload) {
        try {
          const fd = new FormData();
          fd.append("file", f);
          const res = await fetch("/api/files", { method: "POST", headers: authHeaders(), body: fd });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || `${f.name} 上传失败`);
          ok += 1;
          if (data.profile?.summary) profiles.push(data.profile.summary);
        } catch (e) {
          failed.push(e instanceof Error ? e.message : f.name);
        }
      }
      if (ok) setNote(`已上传 ${ok} 个小文件，正在体检…${failed.length ? `（${failed.length} 个失败）` : ""}`);
      if (failed.length) setError(failed.slice(0, 3).join("；"));
      await refresh();
      if (ok) await runInspect();
      else if (profiles.length) setQaText(profiles.join("\n"));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (folderInputRef.current) folderInputRef.current.value = "";
    }
  }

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
        <div className="rounded-xl border border-sky-900/60 bg-sky-950/20 p-3">
          <div className="text-xs font-medium text-sky-300">TB 级数据（最优）</div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
            优先就近计算：在 Server/超算登记绝对路径，不搬原始 FASTQ。必须入平台时用 CLI 直传对象存储。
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

        <div>
          <div className="mb-2 text-xs text-slate-500">小文件网页上传（counts / metadata，≤50MB）</div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={SMALL_FILE_ACCEPT}
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void uploadMany(e.target.files);
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void uploadMany(e.target.files);
            }}
          />
          <div
            className={`rounded-xl border border-dashed px-3 py-4 transition-colors ${
              dragOver ? "border-sky-500 bg-sky-950/40" : "border-slate-700 bg-slate-950/50"
            }`}
            onDragEnter={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer.files?.length) void uploadMany(e.dataTransfer.files);
            }}
          >
            <p className="text-center text-xs text-slate-400">
              {uploading ? "上传中…" : "拖拽文件到此处，或打开文件夹选择"}
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-600 disabled:opacity-50"
              >
                选择文件
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => folderInputRef.current?.click()}
                className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-sky-600 disabled:opacity-50"
              >
                打开文件夹
              </button>
            </div>
            <p className="mt-2 text-center text-[10px] text-slate-500">
              支持多选；「打开文件夹」会选取该目录内文件（tsv/csv/txt/图片/json）
            </p>
          </div>
          <ul className="mt-2 space-y-1 text-xs text-slate-400">
            {files.map((f) => (
              <li key={f.id}>
                {f.kind} · {f.name}
              </li>
            ))}
            {files.length === 0 && <li>尚未上传小文件；仅跑演示时可跳过。</li>}
          </ul>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={uploading || files.length === 0}
              onClick={() => void runInspect()}
              className="rounded border border-slate-600 px-2 py-1 text-[11px] text-slate-200 hover:border-sky-600 disabled:opacity-50"
            >
              重新体检
            </button>
          </div>
          {qaText ? (
            <div className="mt-2 whitespace-pre-wrap rounded-lg border border-amber-900/50 bg-amber-950/20 px-2 py-2 text-[11px] leading-relaxed text-amber-100/90">
              {qaText}
            </div>
          ) : null}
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
