"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

type Module = {
  id: string; label: string; group: string; status: "implemented" | "partial" | "planned" | "blocked";
  dataSource: string; api: string[]; note: string;
};
type Overview = {
  metrics: Record<string, { value: number | null | Record<string, number>; status: string; reason?: string; pending?: number }>;
  recentJobs: { id: string; status: string; pipelineId: string; adapter: string; createdAt: string }[];
};
type ConfigRecord = { namespace: string; key: string; value: unknown; version: number; updatedAt: string; redacted?: boolean };

const statusCopy: Record<Module["status"], string> = { implemented: "已实现", partial: "部分实现", planned: "待实现", blocked: "受阻" };
const statusClass: Record<Module["status"], string> = {
  implemented: "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
  partial: "bg-primary/25 text-foreground",
  planned: "bg-muted text-muted-foreground",
  blocked: "bg-destructive/10 text-destructive",
};
const existingViews: Record<string, { href: string; label: string }> = {
  dashboard: { href: "/ops", label: "现有运维总览" },
  users: { href: "/ops/customers", label: "客户管理" },
  "tool-calls": { href: "/ops/jobs", label: "任务列表" },
  queue: { href: "/ops/jobs", label: "任务队列" },
  changelogs: { href: "/ops/reviews", label: "变更审批" },
  credits: { href: "/ops/ledgers", label: "账本流水" },
  "billing-usage": { href: "/ops/ledgers", label: "账本流水" },
};

function Metric({ label, metric }: { label: string; metric?: Overview["metrics"][string] }) {
  const value = metric?.value;
  const display = value === null || value === undefined ? "—" : typeof value === "object" ? Object.entries(value).map(([k, v]) => `${k}: ${v}`).join(" · ") : value.toLocaleString();
  return <div className="rounded-2xl border border-border bg-card p-4">
    <div className="text-xs text-muted-foreground">{label}</div>
    <div className="mt-2 break-words text-2xl font-semibold text-foreground">{display}</div>
    {metric?.pending !== undefined && <div className="mt-1 text-xs text-muted-foreground">待处理 {metric.pending}</div>}
    {metric?.reason && <div className="mt-1 text-xs text-muted-foreground">{metric.reason}</div>}
  </div>;
}

export default function BiomniAdminPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [modules, setModules] = useState<Module[]>([]);
  const [configs, setConfigs] = useState<ConfigRecord[]>([]);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [namespace, setNamespace] = useState("flags");
  const [configKey, setConfigKey] = useState("");
  const [valueJson, setValueJson] = useState('{\n  "enabled": true\n}');
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const requestIdRef = useRef<string | null>(null);

  const fetchSnapshot = useCallback(async () => {
    const [overviewResponse, catalogResponse, configResponse] = await Promise.all([
      fetch("/api/ops/biomni/overview", { cache: "no-store" }),
      fetch("/api/ops/biomni/catalog", { cache: "no-store" }),
      fetch("/api/ops/biomni/config", { cache: "no-store" }),
    ]);
    if (!overviewResponse.ok || !catalogResponse.ok || !configResponse.ok) {
      const body = await (!overviewResponse.ok ? overviewResponse : !catalogResponse.ok ? catalogResponse : configResponse).json().catch(() => ({}));
      throw new Error(body.error || "需要平台超级管理员会话");
    }
    const [overviewBody, catalogBody, configBody] = await Promise.all([overviewResponse.json(), catalogResponse.json(), configResponse.json()]);
    return { overview: overviewBody as Overview, modules: catalogBody.modules as Module[], configs: configBody.configs as ConfigRecord[] };
  }, []);

  const refresh = useCallback(() => {
    void fetchSnapshot().then(({ overview: nextOverview, modules: nextModules, configs: nextConfigs }) => {
      setError(""); setOverview(nextOverview); setModules(nextModules); setConfigs(nextConfigs);
    }).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : "需要平台超级管理员会话");
      setOverview(null); setModules([]); setConfigs([]);
    });
  }, [fetchSnapshot]);
  useEffect(() => {
    let cancelled = false;
    fetchSnapshot().then(({ overview: nextOverview, modules: nextModules, configs: nextConfigs }) => {
      if (cancelled) return;
      setError(""); setOverview(nextOverview); setModules(nextModules); setConfigs(nextConfigs);
    }).catch((cause: unknown) => {
      if (cancelled) return;
      setError(cause instanceof Error ? cause.message : "需要平台超级管理员会话");
      setOverview(null); setModules([]); setConfigs([]);
    });
    return () => { cancelled = true; };
  }, [fetchSnapshot]);
  const visible = useMemo(() => modules.filter((module) => `${module.id} ${module.label} ${module.group}`.toLowerCase().includes(filter.toLowerCase())), [modules, filter]);
  const groups = [...new Set(visible.map((module) => module.group))];
  const currentConfig = configs.find((config) => config.namespace === namespace && config.key === configKey);

  async function publishConfig(event: React.FormEvent) {
    event.preventDefault();
    setNotice("");
    let value: unknown;
    try { value = JSON.parse(valueJson); } catch { setNotice("配置必须是有效JSON。"); return; }
    const requestId = requestIdRef.current ?? crypto.randomUUID();
    requestIdRef.current = requestId;
    setSaving(true);
    try {
      const response = await fetch("/api/ops/biomni/config", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ namespace, key: configKey, value, reason, requestId, expectedVersion: currentConfig?.version ?? 0 }),
      });
      const body = await response.json();
      setNotice(response.ok ? `发布成功，版本 v${body.version}${body.replayed ? "（幂等重放）" : ""}` : `发布失败：${body.error || response.status}`);
      if (response.ok) { requestIdRef.current = null; refresh(); }
    } catch { setNotice("发布失败：网络请求未完成。"); }
    finally { setSaving(false); }
  }

  return <main className="mx-auto w-full max-w-7xl px-4 py-6 md:px-8">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Platform administration</p>
        <h1 className="mt-1 text-2xl font-semibold text-foreground">Biomni 管理后台</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">运行数据读取现有BioGenius数据库；参考入口按实际后端状态标记。模型调用、token和结算成本等缺失数据明确显示不可用。</p>
      </div>
      <button onClick={refresh} className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground hover:bg-accent">刷新</button>
    </div>
    {error && <div role="alert" className="mt-5 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">{error}。后台数据和配置页面要求平台超级管理员。<Link className="ml-2 underline" href="/ops">前往管理员登录</Link></div>}

    <section aria-label="真实运行指标" className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="用户" metric={overview?.metrics.users} />
      <Metric label="分析任务" metric={overview?.metrics.jobs} />
      <Metric label="任务状态分布" metric={overview?.metrics.jobsByStatus} />
      <Metric label="发票申请" metric={overview?.metrics.invoices} />
      <Metric label="钱包账本记录" metric={overview?.metrics.walletLedgerEntries} />
      <Metric label="反馈" metric={overview?.metrics.feedback} />
      <Metric label="组织" metric={overview?.metrics.organizations} />
      <Metric label="活跃组织成员" metric={overview?.metrics.organizationMembers} />
      <Metric label="额度预留状态" metric={overview?.metrics.usageReservationsByStatus} />
      <Metric label="LLM调用" metric={overview?.metrics.llmCalls} />
      <Metric label="结算成本（分）" metric={overview?.metrics.settledCostFen} />
    </section>

    <section className="mt-8 rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="text-lg font-semibold text-foreground">28 个参考管理入口</h2><p className="mt-1 text-sm text-muted-foreground">状态描述本仓库当前能力，不代表私有上游页面已经还原。</p></div>
        <input aria-label="筛选入口" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="筛选入口" className="rounded-lg border border-border bg-background px-3 py-2 text-sm" />
      </div>
      <div className="mt-5 space-y-6">{groups.map((group) => <div key={group}>
        <h3 className="mb-2 text-sm font-medium text-foreground">{group}</h3>
        <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-muted/60 text-xs text-muted-foreground"><tr><th className="px-3 py-2">入口</th><th className="px-3 py-2">状态</th><th className="px-3 py-2">数据源</th><th className="px-3 py-2">说明</th><th className="px-3 py-2">操作</th></tr></thead>
          <tbody>{visible.filter((module) => module.group === group).map((module) => <tr key={module.id} className="border-t border-border align-top">
            <td className="px-3 py-3 font-medium text-foreground">{module.label}<div className="mt-0.5 font-mono text-[11px] text-muted-foreground">/{module.id}</div></td>
            <td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-xs ${statusClass[module.status]}`}>{statusCopy[module.status]}</span></td>
            <td className="max-w-xs px-3 py-3 text-xs text-muted-foreground">{module.dataSource}</td><td className="max-w-md px-3 py-3 text-xs text-muted-foreground">{module.note}</td>
            <td className="px-3 py-3">{existingViews[module.id] ? <Link className="text-xs text-foreground underline underline-offset-2" href={existingViews[module.id].href}>{existingViews[module.id].label}</Link> : <span className="text-xs text-muted-foreground">—</span>}</td>
          </tr>)}</tbody>
        </table></div>
      </div>)}</div>
    </section>

    <section className="mt-8 grid gap-5 lg:grid-cols-[1fr_1fr]">
      <div className="rounded-2xl border border-border bg-card p-5">
        <h2 className="text-lg font-semibold text-foreground">最近分析任务</h2>
        <p className="mt-1 text-sm text-muted-foreground">来自Job表；此列表不等同于模型调用或工具调用记录。</p>
        {overview?.recentJobs.length ? <div className="mt-4 divide-y divide-border">{overview.recentJobs.map((job) => <div key={job.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><div><div className="font-medium text-foreground">{job.pipelineId}</div><div className="font-mono text-xs text-muted-foreground">{job.id} · {job.adapter}</div></div><div className="text-right text-xs text-muted-foreground">{job.status}<div>{new Date(job.createdAt).toLocaleString()}</div></div></div>)}</div> : <p className="mt-4 text-sm text-muted-foreground">暂无可显示任务。</p>}
      </div>
      <form onSubmit={publishConfig} className="rounded-2xl border border-border bg-card p-5">
        <h2 className="text-lg font-semibold text-foreground">版本化配置发布</h2>
        <p className="mt-1 text-sm text-muted-foreground">发布写入全局配置和不可变变更记录；目前不接管运行时provider密钥，secret字段和值会被拒绝。</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted-foreground">命名空间<select value={namespace} onChange={(e) => { setNamespace(e.target.value); requestIdRef.current = null; }} className="mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground">{["flags", "model-routing", "skills", "capabilities"].map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="text-xs text-muted-foreground">配置键<input list="biomni-config-keys" required value={configKey} onChange={(e) => { setConfigKey(e.target.value); requestIdRef.current = null; }} pattern="[A-Za-z0-9][A-Za-z0-9._/-]{0,119}" className="mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground" /><datalist id="biomni-config-keys">{configs.filter((config) => config.namespace === namespace).map((config) => <option key={config.key} value={config.key} />)}</datalist></label>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>{currentConfig ? currentConfig.redacted ? "当前版本含敏感内容，已隐藏" : `当前配置版本 v${currentConfig.version}` : "新配置（当前版本 v0）"}</span>{currentConfig && !currentConfig.redacted && <button type="button" onClick={() => setValueJson(JSON.stringify(currentConfig.value, null, 2))} className="underline underline-offset-2">加载当前值</button>}</div>
        <label className="mt-2 block text-xs text-muted-foreground">JSON值<textarea required value={valueJson} onChange={(e) => { setValueJson(e.target.value); requestIdRef.current = null; }} rows={6} className="mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs text-foreground" /></label>
        <label className="mt-3 block text-xs text-muted-foreground">变更理由<textarea required minLength={8} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground" /></label>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><button disabled={saving || !overview || Boolean(error)} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{saving ? "发布中…" : "发布新版本"}</button><span aria-live="polite" className="text-sm text-muted-foreground">{notice}</span></div>
      </form>
    </section>
  </main>;
}
