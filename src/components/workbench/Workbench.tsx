"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Typography } from "@heroui/react";
import { authHeaders, clearSession } from "@/lib/client-auth";
import { PRODUCT_NAME_ZH, SLOGAN_ZH } from "@/lib/brand";
import { ChatPane } from "@/components/workbench/ChatPane";
import { PlanPane } from "@/components/workbench/PlanPane";
import { JobsPane } from "@/components/workbench/JobsPane";
import { FileUploader, type ListedFile } from "@/components/workbench/FileUploader";
import { SettingsButton } from "@/components/settings/settings-sheet";
import { getPipeline } from "@/lib/pipelines/catalog";
import { DEFAULT_WORKBENCH_MODE } from "@/lib/workbench/mode";

export type Me = {
  user: { id: string; nickname: string; orgName: string };
  wallet: { availableFen: number; frozenFen: number };
};

type SidebarPlan = { id: string; pipelineId: string; status: string };

type RightTab = "plan" | "jobs" | "files";

const RIGHT_TABS: { id: RightTab; label: string }[] = [
  { id: "plan", label: "计划" },
  { id: "jobs", label: "作业" },
  { id: "files", label: "文件" },
];

function planStatusLabel(s: string): string {
  switch (s) {
    case "draft":
      return "草稿";
    case "confirming":
      return "确认中";
    case "confirmed":
      return "已批准";
    case "planning":
      return "规划中";
    case "orchestrating":
      return "编排中";
    case "done":
      return "已完成";
    default:
      return s || "草稿";
  }
}

/** Catalog lookup is best-effort; unknown pipeline ids must not crash the nav. */
function safePipelineName(pipelineId: string): string {
  try {
    return getPipeline(pipelineId)?.name || "分析计划";
  } catch {
    return "分析计划";
  }
}

/* Inline stroke icons — 1.5px stroke + currentColor, matching the app's line-icon set. */
const Icon = {
  panelLeft: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M6.5 2.5v11" />
    </svg>
  ),
  chevL: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 4 6 8l4 4" />
    </svg>
  ),
  chevR: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 4l4 4-4 4" />
    </svg>
  ),
  plus: () => (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <path d="M8 3v10M3 8h10" />
    </svg>
  ),
  search: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <circle cx="7" cy="7" r="4.5" />
      <path d="m11 11 3 3" />
    </svg>
  ),
  file: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
      <path d="M4 2h5l3 3v9H4z" />
      <path d="M9 2v3h3" />
    </svg>
  ),
  wallet: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3.5" width="12" height="9" rx="2" />
      <path d="M2 6.5h12M10.5 9.5h1.5" />
    </svg>
  ),
  card: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <path d="M2 6.5h12" />
    </svg>
  ),
};

/** Group label used across the sidebar (mirrors ops-shell's uppercase micro-label). */
function SidebarGroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1 px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
      {children}
    </p>
  );
}

/** Sidebar row: token-based active state so light/dark stay consistent. */
function sidebarRowClass(active: boolean): string {
  return active
    ? "flex w-full items-center gap-2 rounded-lg bg-sidebar-accent px-2 py-1.5 text-left text-sidebar-accent-foreground ring-1 ring-sidebar-border"
    : "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground";
}

export function Workbench() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [latestPlanId, setLatestPlanId] = useState<string>("");
  const [refreshJobs, setRefreshJobs] = useState(0);
  const [reviseNonce, setReviseNonce] = useState(0);
  /** Analysis-only surface (former 编排); mode picker removed. */
  const mode = DEFAULT_WORKBENCH_MODE;

  // Layout state (Droid-style three-pane shell).
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightTab>("plan");

  // Left sidebar data (same /api/projects the PlanPane already uses).
  const [plans, setPlans] = useState<SidebarPlan[]>([]);
  const [files, setFiles] = useState<ListedFile[]>([]);
  const [search, setSearch] = useState("");

  const loadMe = useCallback(async () => {
    const res = await fetch("/api/auth/me", { headers: authHeaders() });
    if (!res.ok) {
      router.replace("/login");
      return;
    }
    setMe(await res.json());
  }, [router]);

  const loadSidebar = useCallback(async () => {
    try {
      const res = await fetch("/api/projects", { headers: authHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      setPlans(data.plans || []);
      setFiles(data.files || []);
    } catch {
      /* non-fatal: nav list just stays empty */
    }
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);
  useEffect(() => {
    loadSidebar();
  }, [loadSidebar]);
  // Refresh the project/dataset nav whenever a job ticks (new plan/job appeared).
  useEffect(() => {
    if (refreshJobs) loadSidebar();
  }, [refreshJobs, loadSidebar]);

  // Panel shortcuts — Ctrl/Cmd+B toggles the left rail, Ctrl/Cmd+J the right dock.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "b") {
        e.preventDefault();
        setLeftOpen((v) => !v);
      } else if (k === "j") {
        e.preventDefault();
        setRightOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const q = search.trim().toLowerCase();
  const filteredPlans = useMemo(
    () => plans.filter((p) => safePipelineName(p.pipelineId).toLowerCase().includes(q)),
    [plans, q],
  );
  const uploaded = useMemo(() => files.filter((f) => f.kind !== "output" && f.kind !== "plot"), [files]);
  const filteredFiles = useMemo(() => uploaded.filter((f) => f.name.toLowerCase().includes(q)), [uploaded, q]);

  const openPlan = useCallback((id: string) => {
    setLatestPlanId(id);
    setRightOpen(true);
    setRightTab("plan");
  }, []);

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
    <div className="flex h-screen flex-col bg-background text-foreground">
      {/* ── Top bar — frosted sticky header, token-driven ─────────────────── */}
      <header className="glass sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          {!leftOpen && (
            <button
              type="button"
              onClick={() => setLeftOpen(true)}
              className="pressable rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              title="展开侧栏"
              aria-label="展开侧栏"
            >
              <Icon.panelLeft />
            </button>
          )}
          <div className="min-w-0">
            <Typography.Heading level={5} weight="semibold" className="truncate tracking-wide text-primary">
              {PRODUCT_NAME_ZH}
            </Typography.Heading>
            <Typography type="body-xs" color="muted" className="truncate">
              {SLOGAN_ZH}
            </Typography>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-foreground/80">
          <span className="hidden truncate text-muted-foreground sm:inline">
            {me.user.nickname} · {me.user.orgName}
          </span>
          <Link
            className="pressable flex items-center gap-1.5 rounded-lg bg-muted px-2.5 py-1.5 font-medium hover:bg-accent"
            href="/wallet"
            title="钱包"
          >
            <span className="text-muted-foreground">
              <Icon.wallet />
            </span>
            可用 {(me.wallet.availableFen / 100).toFixed(2)} 积分
          </Link>
          <Link className="rounded-md px-2 py-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" href="/invoices">
            开票
          </Link>
          <Link className="rounded-md px-2 py-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" href="/ops">
            运维
          </Link>
          <SettingsButton />
          <button
            type="button"
            className="rounded-md px-2 py-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => {
              clearSession();
              void fetch("/api/auth/logout", { method: "POST" }).finally(() => router.replace("/login"));
            }}
          >
            退出
          </button>
        </div>
      </header>

      {/* ── Body: three-pane shell ────────────────────────────────────────── */}
      <div className="flex min-h-0 flex-1">
        {/* Left sidebar — project / dataset navigation */}
        {leftOpen ? (
          <aside className="flex w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
            <div className="flex items-center gap-2 border-b border-sidebar-border px-3 py-2.5">
              <span className="flex-1 truncate text-sm font-semibold tracking-tight">
                {PRODUCT_NAME_ZH}
              </span>
              <button
                type="button"
                onClick={() => setLeftOpen(false)}
                className="pressable rounded-md p-1 text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                title="收起侧栏"
                aria-label="收起侧栏"
              >
                <Icon.chevL />
              </button>
            </div>

            <div className="px-3 pt-3">
              <button
                type="button"
                onClick={() => {
                  setLatestPlanId("");
                  setRightOpen(true);
                  setRightTab("plan");
                }}
                className="pressable flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary py-2 text-xs font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
              >
                <Icon.plus />
                新建分析
              </button>
            </div>

            <div className="px-3 py-3">
              <div className="flex items-center gap-1.5 rounded-lg border border-sidebar-border bg-background px-2 py-1.5 focus-within:ring-1 focus-within:ring-ring">
                <span className="text-muted-foreground">
                  <Icon.search />
                </span>
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索项目 / 数据集"
                  className="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
                />
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 pb-3">
              <div>
                <SidebarGroupLabel>分析项目</SidebarGroupLabel>
                {filteredPlans.length === 0 ? (
                  <p className="px-2 text-xs text-muted-foreground">
                    暂无项目。与智生对话或点「新建分析」。
                  </p>
                ) : (
                  <ul className="space-y-0.5">
                    {filteredPlans.map((p) => {
                      const active = p.id === latestPlanId;
                      return (
                        <li key={p.id}>
                          <button
                            type="button"
                            onClick={() => openPlan(p.id)}
                            className={sidebarRowClass(active)}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs">{safePipelineName(p.pipelineId)}</span>
                              <span className="block text-[10px] text-muted-foreground">
                                {planStatusLabel(p.status)}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div>
                <SidebarGroupLabel>数据集</SidebarGroupLabel>
                {filteredFiles.length === 0 ? (
                  <p className="px-2 text-xs text-muted-foreground">尚未上传文件。</p>
                ) : (
                  <ul className="space-y-0.5">
                    {filteredFiles.slice(0, 12).map((f) => (
                      <li
                        key={f.id}
                        className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-sidebar-foreground/80"
                        title={f.name}
                      >
                        <span className="shrink-0 text-muted-foreground">
                          <Icon.file />
                        </span>
                        <span className="truncate">{f.name}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="border-t border-sidebar-border px-3 py-2.5">
              <div className="truncate text-xs font-medium">{me.user.nickname}</div>
              <div className="truncate text-[11px] text-muted-foreground">{me.user.orgName}</div>
            </div>
          </aside>
        ) : (
          <button
            type="button"
            onClick={() => setLeftOpen(true)}
            className="w-9 shrink-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground"
            title="展开侧栏"
            aria-label="展开侧栏"
          >
            <Icon.chevR />
          </button>
        )}

        {/* Center — the primary surface (智生对话) */}
        <main className="grid min-w-0 flex-1 grid-cols-1 bg-background">
          <ChatPane
            mode={mode}
            reviseNonce={reviseNonce}
            onPlan={openPlan}
            onNeedLogin={() => router.replace("/login")}
          />
        </main>

        {/* Right dock — collapsible tabbed panels (计划 / 作业 / 文件) */}
        {rightOpen ? (
          <div className="flex w-96 shrink-0 border-l border-border bg-background">
            {/* Dock rail: icon-tab column, mirrors the Droid right rail */}
            <div className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-border bg-muted/40 py-2">
              <button
                type="button"
                onClick={() => setRightOpen(false)}
                className="pressable rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                title="收起面板"
                aria-label="收起面板"
              >
                <Icon.chevR />
              </button>
              {RIGHT_TABS.map((t) => {
                const active = rightTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setRightTab(t.id)}
                    title={t.label}
                    aria-label={t.label}
                    aria-pressed={active}
                    className={
                      active
                        ? "mt-1 w-8 rounded-lg bg-primary py-2 text-[10px] font-medium leading-tight text-primary-foreground"
                        : "mt-1 w-8 rounded-lg py-2 text-[10px] leading-tight text-muted-foreground hover:bg-accent hover:text-foreground"
                    }
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            <div className="grid min-w-0 flex-1 grid-rows-1">
              {rightTab === "plan" && (
                <PlanPane
                  planId={latestPlanId}
                  onDrafted={(id) => setLatestPlanId(id)}
                  onRequestRevise={() => setReviseNonce((n) => n + 1)}
                  onSubmitted={() => {
                    setRefreshJobs((n) => n + 1);
                    loadMe();
                  }}
                />
              )}
              {rightTab === "jobs" && (
                <JobsPane
                  tick={refreshJobs}
                  onWallet={loadMe}
                  onRequestRevise={() => setReviseNonce((n) => n + 1)}
                />
              )}
              {rightTab === "files" && (
                <section className="flex min-h-0 flex-col bg-background text-foreground">
                  <div className="border-b border-border px-3 py-2 text-xs uppercase tracking-wider text-muted-foreground">
                    文件
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto p-3">
                    <FileUploader files={files} onChanged={loadSidebar} />
                  </div>
                </section>
              )}
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setRightOpen(true)}
            className="w-9 shrink-0 border-l border-border bg-muted/40 text-muted-foreground hover:bg-accent hover:text-foreground"
            title="展开面板"
            aria-label="展开面板"
          >
            <Icon.chevL />
          </button>
        )}
      </div>
    </div>
  );
}
