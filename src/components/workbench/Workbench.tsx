"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { authHeaders, clearSession } from "@/lib/client-auth";
import { PRODUCT_NAME_ZH, SLOGAN_ZH } from "@/lib/brand";
import { ChatPane } from "@/components/workbench/ChatPane";
import { PlanPane } from "@/components/workbench/PlanPane";
import { JobsPane } from "@/components/workbench/JobsPane";
import { SettingsButton } from "@/components/settings/settings-sheet";

export type Me = {
  user: { id: string; nickname: string; orgName: string };
  wallet: { availableFen: number; frozenFen: number };
};

export function Workbench() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [latestPlanId, setLatestPlanId] = useState<string>("");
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
    loadMe();
  }, [loadMe]);

  if (!me) {
    return (
      <div className="flex h-screen items-center justify-center text-muted-foreground">
        加载{PRODUCT_NAME_ZH}…
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-background">
      <header className="flex items-center justify-between border-b border-border bg-card px-4 py-2.5">
        <div>
          <div className="text-sm font-semibold tracking-wide text-sky-700 dark:text-sky-300">{PRODUCT_NAME_ZH}</div>
          <div className="text-xs text-muted-foreground">{SLOGAN_ZH}</div>
        </div>
        <div className="flex items-center gap-3 text-xs text-foreground/80">
          <span>
            {me.user.nickname} · {me.user.orgName}
          </span>
          <Link className="rounded bg-muted px-2 py-1 hover:bg-accent" href="/wallet">
            可用 {(me.wallet.availableFen / 100).toFixed(2)} 积分
          </Link>
          <Link className="hover:text-sky-700 dark:hover:text-sky-300" href="/invoices">
            开票
          </Link>
          <Link className="hover:text-sky-700 dark:hover:text-sky-300" href="/ops">
            运维
          </Link>
          <SettingsButton />
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => {
              clearSession();
              void fetch("/api/auth/logout", { method: "POST" }).finally(() => router.replace("/login"));
            }}
          >
            退出
          </button>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-3">
        <ChatPane
          onPlan={(id) => setLatestPlanId(id)}
          onNeedLogin={() => router.replace("/login")}
        />
        <PlanPane
          planId={latestPlanId}
          onDrafted={(id) => setLatestPlanId(id)}
          onSubmitted={() => {
            setRefreshJobs((n) => n + 1);
            loadMe();
          }}
        />
        <JobsPane tick={refreshJobs} onWallet={loadMe} />
      </div>
    </div>
  );
}
