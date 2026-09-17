"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Typography } from "@heroui/react";
import { authHeaders, clearSession } from "@/lib/client-auth";
import { PRODUCT_NAME_ZH, SLOGAN_ZH } from "@/lib/brand";
import { ChatPane } from "@/components/workbench/ChatPane";
import { PlanPane } from "@/components/workbench/PlanPane";
import { JobsPane } from "@/components/workbench/JobsPane";
import { SettingsButton } from "@/components/settings/settings-sheet";
import {
  WORKBENCH_MODES,
  WORKBENCH_MODE_HINTS,
  WORKBENCH_MODE_LABELS,
  parseWorkbenchMode,
  type WorkbenchMode,
} from "@/lib/workbench/mode";

export type Me = {
  user: { id: string; nickname: string; orgName: string };
  wallet: { availableFen: number; frozenFen: number };
};

export function Workbench() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [me, setMe] = useState<Me | null>(null);
  const [latestPlanId, setLatestPlanId] = useState<string>("");
  const [refreshJobs, setRefreshJobs] = useState(0);
  const [reviseNonce, setReviseNonce] = useState(0);
  const [mode, setMode] = useState<WorkbenchMode>(() => parseWorkbenchMode(searchParams.get("mode")) || "orchestrate");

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

  useEffect(() => {
    const fromUrl = parseWorkbenchMode(searchParams.get("mode"));
    if (fromUrl && fromUrl !== mode) setMode(fromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync URL → state only
  }, [searchParams]);

  function selectMode(next: WorkbenchMode) {
    setMode(next);
    const params = new URLSearchParams(searchParams.toString());
    params.set("mode", next);
    router.replace(`/?${params.toString()}`, { scroll: false });
  }

  if (!me) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Typography type="body-sm" color="muted">
          加载{PRODUCT_NAME_ZH}…
        </Typography>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-background">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <div>
            <Typography.Heading level={5} weight="semibold" className="tracking-wide text-sky-700 dark:text-sky-300">
              {PRODUCT_NAME_ZH}
            </Typography.Heading>
            <Typography type="body-xs" color="muted">
              {SLOGAN_ZH}
            </Typography>
          </div>
          <div
            className="flex rounded-lg border border-border bg-background p-0.5"
            role="tablist"
            aria-label="工作台模式"
          >
            {WORKBENCH_MODES.map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                title={WORKBENCH_MODE_HINTS[m]}
                onClick={() => selectMode(m)}
                className={
                  mode === m
                    ? "rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white"
                    : "rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                }
              >
                {WORKBENCH_MODE_LABELS[m]}
              </button>
            ))}
          </div>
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
      <Typography
        type="body-xs"
        color="muted"
        className="border-b border-border bg-muted/40 px-4 py-1"
      >
        {WORKBENCH_MODE_HINTS[mode]} · 跑算前均须确认并预冻结
      </Typography>
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-3">
        <ChatPane
          mode={mode}
          reviseNonce={reviseNonce}
          onPlan={(id) => setLatestPlanId(id)}
          onNeedLogin={() => router.replace("/login")}
        />
        <PlanPane
          planId={latestPlanId}
          mode={mode}
          onDrafted={(id) => setLatestPlanId(id)}
          onRequestRevise={() => setReviseNonce((n) => n + 1)}
          onSubmitted={() => {
            setRefreshJobs((n) => n + 1);
            loadMe();
          }}
        />
        <JobsPane
          tick={refreshJobs}
          onWallet={loadMe}
          onRequestRevise={() => setReviseNonce((n) => n + 1)}
        />
      </div>
    </div>
  );
}
