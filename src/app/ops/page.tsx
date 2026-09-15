"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

export default function OpsPage() {
  const [data, setData] = useState<{
    pipelines?: { id: string; name: string; priceCopy?: string; requiresTianhe?: string }[];
    comingSoon?: { id: string; name: string }[];
    jobs?: { id: string; status: string; pipelineId: string; user?: { phone: string } }[];
    ledgers?: { id: string; kind: string; amountFen: number; note: string }[];
  }>({});
  useEffect(() => {
    fetch("/api/ops")
      .then((r) => r.json())
      .then(setData);
  }, []);
  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <Link href="/" className="text-sm text-sky-400">
        ← 工作台
      </Link>
      <h1 className="mt-4 text-2xl font-semibold">运维台</h1>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <section className="rounded-xl border border-slate-800 p-4">
          <h2 className="text-sm text-slate-400">Pipeline 版本</h2>
          <ul className="mt-2 text-sm">
            {data.pipelines?.map((p) => (
              <li key={p.id} className="flex justify-between gap-2 text-slate-200">
                <span>{p.name}</span>
                <span className="text-xs text-slate-500">
                  {p.priceCopy} · {p.requiresTianhe === "tianhe" ? "天河" : p.requiresTianhe === "hybrid" ? "混合" : "本地"}
                </span>
              </li>
            ))}
            {data.comingSoon?.map((p) => (
              <li key={p.id} className="text-slate-500">
                {p.name}（即将上线）
              </li>
            ))}
          </ul>
        </section>
        <section className="rounded-xl border border-slate-800 p-4">
          <h2 className="text-sm text-slate-400">最近任务</h2>
          <ul className="mt-2 space-y-1 text-xs text-slate-300">
            {data.jobs?.map((j) => (
              <li key={j.id}>
                {j.pipelineId} · {j.status} · {j.user?.phone}
              </li>
            ))}
          </ul>
        </section>
      </div>
      <section className="mt-4 rounded-xl border border-slate-800 p-4">
        <h2 className="text-sm text-slate-400">钱包流水</h2>
        <ul className="mt-2 space-y-1 text-xs">
          {data.ledgers?.map((l) => (
            <li key={l.id}>
              {l.kind} {(l.amountFen / 100).toFixed(2)} {l.note}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
