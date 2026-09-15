"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";

type Job = {
  id: string;
  status: string;
  pipelineId: string;
  logTail: string;
  cpus: number;
  bill?: { frozenFen: number; actualFen: number; status: string };
};

export function JobsPane({ tick, onWallet }: { tick: number; onWallet: () => void }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [current, setCurrent] = useState<Job | null>(null);

  async function load() {
    const res = await fetch("/api/jobs", { headers: authHeaders() });
    const data = await res.json();
    setJobs(data.jobs || []);
    if (data.jobs?.[0]) {
      const one = await fetch(`/api/jobs/${data.jobs[0].id}`, { headers: authHeaders() }).then((r) => r.json());
      setCurrent(one.job);
      onWallet();
    }
  }

  useEffect(() => {
    load();
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [tick]);

  return (
    <section className="flex min-h-0 flex-col bg-background">
      <div className="border-b border-border px-3 py-2 text-xs uppercase tracking-wider text-muted-foreground">
        任务 / 账单 / 结果
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-sm">
        {jobs.map((j) => (
          <button
            key={j.id}
            type="button"
            onClick={async () => {
              const one = await fetch(`/api/jobs/${j.id}`, { headers: authHeaders() }).then((r) => r.json());
              setCurrent(one.job);
            }}
            className="block w-full rounded-lg border border-border bg-card px-3 py-2 text-left hover:border-sky-400 dark:hover:border-sky-700"
          >
            <div className="flex justify-between text-xs">
              <span className="text-foreground">{j.pipelineId}</span>
              <span className="text-sky-700 dark:text-sky-300">{j.status}</span>
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">{j.id}</div>
          </button>
        ))}
        {current && (
          <div className="rounded-xl border border-border bg-card p-3">
            <div className="text-foreground">{current.status}</div>
            {current.bill && (
              <div className="mt-1 text-xs text-muted-foreground">
                冻结 {(current.bill.frozenFen / 100).toFixed(2)} · 实结 {(current.bill.actualFen / 100).toFixed(2)} ·{" "}
                {current.bill.status}
              </div>
            )}
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-[11px] text-muted-foreground">
              {current.logTail || "等待日志…"}
            </pre>
            {current.status === "completed" && (
              <a
                className="mt-2 inline-block text-xs text-sky-700 underline dark:text-sky-300"
                href={`/api/jobs/${current.id}/download`}
              >
                下载交付包
              </a>
            )}
            {current.status === "running" && (
              <button
                type="button"
                className="mt-2 block text-xs text-rose-600 dark:text-rose-300"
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
