"use client";

import { useEffect, useState } from "react";
import { authHeaders, fileAuthQuery } from "@/lib/client-auth";

type Output = { name: string; relPath: string; size: number; preview?: boolean };

type Job = {
  id: string;
  status: string;
  pipelineId: string;
  logTail: string;
  cpus: number;
  userId?: string;
  projectId?: string;
  bill?: { frozenFen: number; actualFen: number; status: string };
  outputs?: Output[];
};

export function JobsPane({
  tick,
  activeJobId,
  onWallet,
}: {
  tick: number;
  activeJobId: string;
  onWallet: () => void;
}) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [current, setCurrent] = useState<Job | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [report, setReport] = useState("");

  async function loadOne(id: string) {
    const one = await fetch(`/api/jobs/${id}`, { headers: authHeaders() }).then((r) => r.json());
    setCurrent(one.job);
    onWallet();
    return one.job as Job;
  }

  async function load() {
    const res = await fetch("/api/jobs", { headers: authHeaders() });
    const data = await res.json();
    const list = (data.jobs || []) as Job[];
    setJobs(list);
    const pick = activeJobId && list.some((j) => j.id === activeJobId) ? activeJobId : list[0]?.id;
    if (pick) await loadOne(pick);
  }

  useEffect(() => {
    void Promise.resolve().then(() => load());
    const t = setInterval(() => void load(), 2500);
    return () => clearInterval(t);
  }, [tick, activeJobId]);

  useEffect(() => {
    const svg = current?.outputs?.find((o) => o.name.endsWith(".svg"));
    const md = current?.outputs?.find((o) => o.name.endsWith(".md"));
    let objectUrl = "";
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setPreviewUrl("");
      setReport("");
    });
    if (svg) {
      fetch(`/api/files/${svg.relPath}`, { headers: authHeaders() })
        .then((r) => (r.ok ? r.blob() : null))
        .then((b) => {
          if (!b || cancelled) return;
          objectUrl = URL.createObjectURL(b);
          setPreviewUrl(objectUrl);
        })
        .catch(() => undefined);
    }
    if (md) {
      fetch(`/api/files/${md.relPath}`, { headers: authHeaders() })
        .then((r) => (r.ok ? r.text() : ""))
        .then((text) => {
          if (!cancelled) setReport(text);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [current?.id, current?.status, current?.outputs?.length]);

  async function downloadPack(id: string) {
    const res = await fetch(`/api/jobs/${id}/download?${fileAuthQuery()}`, { headers: authHeaders() });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${id}-delivery.tgz`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="flex min-h-0 flex-col bg-slate-950">
      <div className="border-b border-slate-800 px-3 py-2 text-xs uppercase tracking-wider text-slate-500">
        任务 / 账单 / 结果
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-sm">
        {jobs.map((j) => (
          <button
            key={j.id}
            type="button"
            onClick={() => void loadOne(j.id)}
            className={`block w-full rounded-lg border px-3 py-2 text-left hover:border-sky-700 ${
              current?.id === j.id ? "border-sky-600 bg-slate-900" : "border-slate-800 bg-slate-900"
            }`}
          >
            <div className="flex justify-between text-xs">
              <span className="text-slate-200">{j.pipelineId}</span>
              <span className="text-sky-300">{j.status}</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500">{j.id}</div>
          </button>
        ))}
        {current && (
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
            <div className="text-slate-200">{current.status}</div>
            {current.bill && (
              <div className="mt-1 text-xs text-slate-400">
                冻结 {(current.bill.frozenFen / 100).toFixed(2)} · 实结 {(current.bill.actualFen / 100).toFixed(2)} ·{" "}
                {current.bill.status}
              </div>
            )}
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-[11px] text-slate-400">
              {current.logTail || "等待日志…"}
            </pre>
            {previewUrl && (
              // SVG blob preview from job outputs; next/image does not apply.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewUrl} alt="分析结果图" className="mt-3 w-full rounded-lg border border-slate-800" />
            )}
            {report && (
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-[11px] text-slate-300">{report}</pre>
            )}
            {current.outputs && current.outputs.length > 0 && (
              <ul className="mt-2 space-y-1 text-[11px] text-slate-400">
                {current.outputs.map((o) => (
                  <li key={o.relPath}>{o.name}</li>
                ))}
              </ul>
            )}
            {current.status === "completed" && (
              <button
                type="button"
                className="mt-2 inline-block text-xs text-sky-300 underline"
                onClick={() => void downloadPack(current.id)}
              >
                下载交付包
              </button>
            )}
            {current.status === "running" && (
              <button
                type="button"
                className="mt-2 block text-xs text-rose-300"
                onClick={async () => {
                  await fetch(`/api/jobs/${current.id}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json", ...authHeaders() },
                    body: JSON.stringify({ forceAccruedFen: (current.bill?.frozenFen || 1) + 1 }),
                  });
                  await load();
                }}
              >
                模拟欠费熔断（测试）
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
