"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { authHeaders, clearSession } from "@/lib/client-auth";
import { ChatPane } from "@/components/workbench/ChatPane";
import { PlanPane } from "@/components/workbench/PlanPane";
import { JobsPane } from "@/components/workbench/JobsPane";

export type Me = {
  user: { id: string; nickname: string; orgName: string };
  wallet: { availableFen: number; frozenFen: number };
};

export function Workbench() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [latestPlanId, setLatestPlanId] = useState<string>("");
  const [activeJobId, setActiveJobId] = useState<string>("");
  const [refreshJobs, setRefreshJobs] = useState(0);

  const loadMe = useCallback(async () => {
    const res = await fetch("/api/auth/me", { headers: authHeaders() });
    if (!res.ok) {
      router.replace("/login");
      return;
    }
    setMe(await res.json());
  }, [router]);

  useEffect(() => {
    void Promise.resolve().then(() => loadMe());
  }, [loadMe]);

  const onNeedLogin = useCallback(() => {
    router.replace("/login");
  }, [router]);
  const onPlan = useCallback((id: string) => setLatestPlanId(id), []);

  if (!me) {
    return <div className="flex h-screen items-center justify-center text-slate-400">加载智生云算…</div>;
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-4 py-2.5">
        <div>
          <div className="text-sm font-semibold tracking-wide text-sky-300">BioGenius · 智生云算</div>
          <div className="text-xs text-slate-400">
            AI-Driven Bioinformatics Agent Platform · 智生：AI 智能体驱动的生信分析平台
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-300">
          <span>
            {me.user.nickname} · {me.user.orgName}
          </span>
          <Link className="rounded bg-slate-800 px-2 py-1 hover:bg-slate-700" href="/wallet">
            可用 {(me.wallet.availableFen / 100).toFixed(2)} 积分
          </Link>
          <Link className="hover:text-sky-300" href="/ops">
            运维
          </Link>
          <button
            type="button"
            className="text-slate-500 hover:text-slate-200"
            onClick={() => {
              clearSession();
              router.replace("/login");
            }}
          >
            退出
          </button>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-3">
        <ChatPane onPlan={onPlan} onNeedLogin={onNeedLogin} />
        <PlanPane
          planId={latestPlanId}
          onSubmitted={(jobId) => {
            setActiveJobId(jobId);
            setRefreshJobs((n) => n + 1);
            loadMe();
          }}
        />
        <JobsPane tick={refreshJobs} activeJobId={activeJobId} onWallet={loadMe} />
      </div>
    </div>
  );
}
