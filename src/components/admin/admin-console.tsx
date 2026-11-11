"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Activity, ArrowDownToLine, ArrowRight, Building2, Check, ChevronLeft, ChevronRight, Clock3, Database, FileText, Info, RefreshCw, Search, ShieldCheck, X } from "lucide-react";
import { findAdminSection } from "@/lib/ops/biomni/admin-navigation";
import { ADMIN_SUPERSEDED } from "@/lib/admin/navigation";
import { ADMIN_SESSION_EXPIRED_EVENT } from "@/lib/admin/client";
import type { ConsoleColumn, ConsoleData, ConsoleWindow } from "@/lib/ops/biomni/console-types";
import { ConfigurationPanel, OrganizationCreatePanel } from "./admin-management-forms";
import { ReferenceConsole } from "./reference-console";
import { AtlasInventory } from "./atlas-inventory";
import { cn } from "@/lib/utils";

const STATUS_NAMES: Record<string, string> = {
  queued: "排队中", planning: "规划中", running: "运行中", completed: "已完成", success: "成功",
  succeeded: "成功", failed: "失败", cancelled: "已取消", cancelling: "取消中", active: "活跃",
  inactive: "停用", waiting_for_approval: "待审批", approving: "审批中", funding_unknown: "冻结待核实",
  outcome_unknown: "执行结果待核实", settled: "已结算", forfeit: "已扣除", reserved: "已预留",
  closed: "已关闭", available: "可用", registered: "已登记", partial: "部分接入", configured: "已配置",
  unavailable: "未接入", blocked: "受阻", pending: "待处理", enabled: "已启用", disabled: "未启用",
};
const SUCCESS = new Set(["completed", "success", "succeeded", "active", "settled", "available", "enabled"]);
const FAILURE = new Set(["failed", "outcome_unknown", "funding_unknown", "blocked"]);
const STATUS_FILTERS: Record<string, string[]> = {
  queue: ["queued", "planning", "running", "waiting_for_approval", "cancelling"],
  "tool-calls": ["running", "completed", "failed"],
  "enterprise-orgs": ["active", "inactive"],
  "billing-usage": ["running", "settled", "forfeit"],
};
const NO_SEARCH = new Set(["dashboard", "dashboard/legacy", "insights", "query-analytics"]);
const LIVE_SECTIONS = new Set(["dashboard", "dashboard/legacy", "insights", "query-analytics", "queue"]);
const LIVE_REFRESH_MS = 10_000;

/** Integer fen → CNY display string; input stays integer fen, output is yuan. */
export function amount(value: number) {
  return new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", maximumFractionDigits: 2 }).format(value / 100);
}

/** Cell rendering shared by the table, detail drawer and CSV value semantics. */
export function display(value: unknown, format?: string, field?: string) {
  if (field === "dailyLimitFen" && value === null) return "未设日上限";
  if (value === null || value === undefined || value === "") return "—";
  if (format === "money" && typeof value === "number") return amount(value);
  if (format === "number" && typeof value === "number") return value.toLocaleString("zh-CN");
  if (format === "date") {
    const date = new Date(String(value));
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("zh-CN", { hour12: false });
  }
  return String(value);
}

/**
 * Metric values keep the known-zero / unknown-null distinction: an empty ledger
 * is a known zero and renders as a number, while a metric with no persisted
 * source renders as an em dash instead of collapsing into zero.
 */
export function formatMetricValue(value: number | null, format?: "number" | "money"): string {
  if (value === null) return "—";
  if (format === "money") return amount(value);
  return value.toLocaleString("zh-CN");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

/** A finite, non-negative integer (total/take/skip counters). NaN/Infinity/fractional/negative fail closed. */
function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** A finite number (trend/metric values); NaN and ±Infinity fail closed. */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const COLUMN_FORMATS = new Set(["text", "date", "money", "status", "number"]);
const METRIC_FORMATS = new Set(["number", "money"]);

/**
 * Runtime shape guard for the console response. An error envelope or a malformed
 * body must surface as an error state, never as a usable (but wrong) list.
 *
 * Beyond the top-level array checks, every column / row / metric element is
 * validated for its structure and the fields the renderer actually reads. A
 * null, primitive, array, or bad-column-key element fails closed instead of
 * crashing the table or CSV renderer. Known-zero money, a null daily allowance,
 * an absent window, and the existing CSV semantics are left untouched.
 */
export function isConsoleData(body: unknown): body is ConsoleData {
  if (!isRecord(body)) return false;
  const value = body as Record<string, unknown>;
  if (typeof value.section !== "string" || typeof value.title !== "string") return false;
  if (!["available", "partial", "unavailable"].includes(String(value.availability))) return false;
  if (!Array.isArray(value.columns) || !Array.isArray(value.rows) || !Array.isArray(value.metrics)) return false;

  // Text fields the renderer prints verbatim (source/generatedAt/description) or
  // as a React child (notice). A non-string here is an object/array that React
  // would reject as a child, so it must fail closed rather than throw at render.
  if (!isString(value.source)) return false;
  if (!isString(value.generatedAt)) return false;
  if (!isString(value.description)) return false;
  if (value.notice !== undefined && !isString(value.notice)) return false;

  // Counting controls drive pagination math and `total.toLocaleString()`; a
  // non-finite/non-integer/negative value (or `{}`) would crash or mis-render.
  if (!isNonNegativeInteger(value.total)) return false;
  if (!isNonNegativeInteger(value.take)) return false;
  if (!isNonNegativeInteger(value.skip)) return false;

  for (const raw of value.columns) {
    if (!isRecord(raw)) return false;
    const column = raw as Record<string, unknown>;
    if (!nonEmptyString(column.key) || typeof column.label !== "string") return false;
    if (column.format !== undefined && !COLUMN_FORMATS.has(String(column.format))) return false;
  }
  for (const raw of value.rows) {
    if (!isRecord(raw)) return false;
  }
  for (const raw of value.metrics) {
    if (!isRecord(raw)) return false;
    const metric = raw as Record<string, unknown>;
    if (typeof metric.label !== "string") return false;
    // A known-zero is a finite number; an unknown is null. NaN/Infinity are
    // neither and must fail closed instead of rendering an invalid metric.
    if (metric.value !== null && !isFiniteNumber(metric.value)) return false;
    if (metric.format !== undefined && !METRIC_FORMATS.has(String(metric.format))) return false;
    if (metric.hint !== undefined && typeof metric.hint !== "string") return false;
  }

  // Trend series is only present on dashboard; when present every entry must
  // carry a string label and a finite value (`series: [null]` must fail).
  const series = value.series;
  if (series !== undefined) {
    if (!Array.isArray(series)) return false;
    for (const raw of series) {
      if (!isRecord(raw)) return false;
      const entry = raw as Record<string, unknown>;
      if (!isString(entry.label) || !isFiniteNumber(entry.value)) return false;
    }
  }

  const window = value.window;
  if (window !== undefined) {
    if (!isRecord(window)) return false;
    const win = window as Record<string, unknown>;
    if (!["utc-day-range", "all-time"].includes(String(win.kind))) return false;
    if (typeof win.label !== "string" || typeof win.definition !== "string") return false;
    // A utc-day-range must carry a finite non-negative day count; all-time has none.
    if (win.kind === "utc-day-range") {
      if (win.days !== undefined && !isNonNegativeInteger(win.days)) return false;
    }
    if (!isString(win.timezone)) return false;
  }
  return true;
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

/**
 * Page export that keeps the counting scope attached to the numbers. Money
 * cells are converted from integer fen to yuan so the "（元）" column header
 * never lies; null stays empty (distinct from 0) and no internal URI or secret
 * can appear because rows are already whitelisted upstream.
 */
export function buildPageCsv(columns: ConsoleColumn[], rows: Record<string, unknown>[], window?: ConsoleWindow, meta?: { source?: string; generatedAt?: string; total?: number }): string {
  const scope: [string, string][] = [
    ["统计口径", window?.label ?? "未知"],
    ["时区", window?.timezone ?? "未知"],
    ["口径定义", window?.definition ?? "旧响应未返回窗口定义，不默认按日窗口展示"],
    ["数据来源", meta?.source ?? ""],
    ["更新时间", meta?.generatedAt ?? ""],
    ["记录总数", meta?.total === undefined ? "" : String(meta.total)],
    ["列值约定", "金额列已由整数分换算为元；空值表示未设置或不可用(null)，与 0 不同；不含内部 URI 或机密正文。"],
  ];
  const lines = [
    ...scope.map(([key, value]) => `${csvCell(key)},${csvCell(value)}`),
    "",
    columns.map((column) => csvCell(column.label)).join(","),
    ...rows.map((row) => columns.map((column) => {
      const raw = row[column.key];
      if (column.format === "money" && typeof raw === "number") return csvCell((raw / 100).toFixed(2));
      return csvCell(raw);
    }).join(",")),
  ];
  return "\uFEFF" + lines.join("\r\n");
}

function Status({ value }: { value: unknown }) {
  const status = String(value ?? "");
  return <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-medium", SUCCESS.has(status) ? "bg-primary/10 text-primary" : FAILURE.has(status) ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground")}>
    <span className="h-1 w-1 rounded-full bg-current" />{(STATUS_NAMES[status] ?? status) || "—"}
  </span>;
}

function Trend({ series, days, window }: { series: { label: string; value: number }[]; days: number; window?: ConsoleWindow }) {
  const max = Math.max(1, ...series.map((entry) => entry.value));
  const width = 600; const height = 170; const step = width / Math.max(series.length, 1);
  const range = window?.kind === "utc-day-range" ? window.label : `近 ${days} 天 · 按 UTC 日期统计新增任务数`;
  return <div className="rounded-xl border border-border bg-card p-5">
    <div className="flex items-center justify-between gap-3"><div><h2 className="text-sm font-semibold">任务创建趋势</h2><p className="mt-1 text-[11px] text-muted-foreground">{range}</p></div><span className="inline-flex items-center gap-1.5 text-[10px] text-muted-foreground"><span className="h-1.5 w-1.5 rounded-full bg-primary" />新增任务</span></div>
    <svg role="img" aria-label={`近${days}天每天新增任务数`} viewBox={`0 0 ${width} ${height + 25}`} className="mt-6 h-48 w-full overflow-visible">
      {[0, 0.5, 1].map((fraction) => <g key={fraction}><line x1={25} y1={height - 10 - fraction * 140} x2={width} y2={height - 10 - fraction * 140} className="stroke-border" strokeDasharray="3 4" /><text x={0} y={height - 7 - fraction * 140} className="fill-muted-foreground text-[9px]">{Math.ceil(max * fraction)}</text></g>)}
      {series.map((entry, index) => {
        const barHeight = entry.value / max * 140;
        const x = 30 + index * (width - 40) / Math.max(series.length, 1);
        return <g key={entry.label}><title>{entry.label}：{entry.value} 个任务</title><rect x={x} y={height - 10 - barHeight} width={Math.max(2, step * 0.42)} height={barHeight} rx={3} className="fill-primary/75" />
          {(index === 0 || index === series.length - 1 || index % Math.ceil(series.length / 5) === 0) && <text x={x} y={height + 12} className="fill-muted-foreground text-[9px]">{entry.label.slice(5)}</text>}
        </g>;
      })}
    </svg>
    <p className="mt-3 text-[10px] text-muted-foreground">来源：Job 创建记录 · 纵轴：任务数（个）· 横轴：日期 · 趋势仅统计该窗口内新增任务，上方卡片为全量累计</p>
  </div>;
}

export function WindowPanel({ window }: { window?: ConsoleWindow }) {
  if (!window) {
    return <section aria-label="统计口径" className="mt-6 rounded-xl border border-border bg-card p-5">
      <div className="flex items-center gap-2"><Clock3 size={14} className="text-muted-foreground" /><h2 className="text-sm font-semibold">统计口径</h2></div>
      <dl className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-3">
        <div><dt className="text-[10px] text-muted-foreground">时间区间</dt><dd className="mt-1.5 text-xs font-medium">未知</dd></div>
        <div><dt className="text-[10px] text-muted-foreground">时区</dt><dd className="mt-1.5 text-xs font-medium">未知</dd></div>
        <div><dt className="text-[10px] text-muted-foreground">口径定义</dt><dd className="mt-1.5 text-xs leading-5 text-muted-foreground">旧响应未返回窗口定义，无法确认计数口径；不默认按日窗口展示。</dd></div>
      </dl>
    </section>;
  }
  return <section aria-label="统计口径" className="mt-6 rounded-xl border border-border bg-card p-5">
    <div className="flex items-center gap-2"><Clock3 size={14} className="text-muted-foreground" /><h2 className="text-sm font-semibold">统计口径</h2></div>
    <dl className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-3">
      <div><dt className="text-[10px] text-muted-foreground">时间区间</dt><dd className="mt-1.5 text-xs font-medium">{window.label}</dd></div>
      <div><dt className="text-[10px] text-muted-foreground">时区</dt><dd className="mt-1.5 text-xs font-medium">{window.timezone}</dd></div>
      <div><dt className="text-[10px] text-muted-foreground">口径定义</dt><dd className="mt-1.5 text-xs leading-5 text-muted-foreground">{window.definition}</dd></div>
    </dl>
  </section>;
}

export function AdminConsole({ section }: { section: string }) {
  // Stable router wrapper with no hooks. The reference library is served by
  // /api/ops/references (its own console) and every other section by the generic
  // /api/ops/biomni/console flow. All hooks live in AdminSectionConsole so a
  // client-side switch between /admin/resources and a normal section never
  // changes this wrapper's hook sequence (no conditional-hook violation).
  if (section === "resources") return <ReferenceConsole />;
  if (section === "atlas-inventory") return <AtlasInventory />;
  return <AdminSectionConsole section={section} />;
}

function AdminSectionConsole({ section }: { section: string }) {
  const page = findAdminSection(section)!;
  const [data, setData] = useState<ConsoleData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [authStatus, setAuthStatus] = useState(0);
  const [hasAccess, setHasAccess] = useState(false);
  const [query, setQuery] = useState("");
  const [draftQuery, setDraftQuery] = useState("");
  const [status, setStatus] = useState("");
  const [days, setDays] = useState(7);
  const [skip, setSkip] = useState(0);
  const [take, setTake] = useState(25);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<Record<string, unknown> | null>(null);
  const detail = useRef<HTMLDivElement>(null);
  const sessionExpired = useRef(false);
  const stopLoading = useRef<(() => void) | null>(null);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const onUnauthorized = useCallback((status: number) => {
    if (sessionExpired.current) return;
    sessionExpired.current = true;
    stopLoading.current?.();
    setLoading(false);
    setData(null); setSelected(null); setHasAccess(false); setAuthStatus(status);
    // 统一外壳监听该事件并 refresh 服务端布局 → 回到唯一登录屏。
    window.dispatchEvent(new Event(ADMIN_SESSION_EXPIRED_EVENT));
  }, []);

  useEffect(() => {
    if (sessionExpired.current) return;
    const controller = new AbortController();
    const live = LIVE_SECTIONS.has(section);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Discard the previous privileged snapshot before a scoped request.
    setLoading(true); setError(""); setData(null); setSelected(null);
    const params = new URLSearchParams({ section, take: String(take), skip: String(skip), days: String(days) });
    if (query) params.set("q", query);
    if (status) params.set("status", status);

    let inFlight = false;
    const load = async () => {
      if (inFlight || controller.signal.aborted) return;
      inFlight = true;
      try {
        const response = await fetch(`/api/ops/biomni/console?${params}`, { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          onUnauthorized(response.status);
          return;
        }
        if (!response.ok) throw new Error("后台数据暂时不可用，请重试。未展示上一次的缓存数据。");
        const body: unknown = await response.json();
        if (controller.signal.aborted) return;
        if (!isConsoleData(body)) throw new Error("后台返回了无法识别的数据，未将其渲染为可用列表。");
        setError(""); setAuthStatus(0); setHasAccess(true); setData(body);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setData(null); setSelected(null);
          setError(cause instanceof Error ? cause.message : "后台数据暂时不可用。");
        }
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    const refreshVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = live ? window.setInterval(refreshVisible, LIVE_REFRESH_MS) : undefined;
    const stop = () => {
      controller.abort();
      if (timer !== undefined) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("focus", refreshVisible);
      if (stopLoading.current === stop) stopLoading.current = null;
    };
    stopLoading.current = stop;
    if (live) {
      document.addEventListener("visibilitychange", refreshVisible);
      window.addEventListener("focus", refreshVisible);
      refreshVisible();
    } else {
      void load();
    }
    return stop;
  }, [section, query, status, skip, take, days, revision, onUnauthorized]);

  const isDashboard = ["dashboard", "dashboard/legacy", "insights"].includes(section);
  const canFilter = data && data.availability !== "unavailable";
  const namespace = section === "model-routing" ? "model-routing" : section === "skills" ? "skills" : section === "capabilities" ? "capabilities" : null;
  function exportPage() {
    if (!data?.rows.length) return;
    const csv = buildPageCsv(data.columns, data.rows, data.window, { source: data.source, generatedAt: data.generatedAt, total: data.total });
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `bioagent-${section.replaceAll("/", "-")}-page-${Math.floor(skip / take) + 1}.csv`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="w-full">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="text-[10px] font-medium uppercase tracking-[0.15em] text-muted-foreground">Administration / {page.englishName}</p>
        <h1 className="mt-2 text-[26px] font-semibold tracking-tight">{page.name}</h1><p className="mt-2 max-w-2xl text-xs leading-6 text-muted-foreground">{page.description}</p>
      </div>
      <div className="flex items-center gap-2 pt-1">
        {isDashboard && <label className="flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-xs text-muted-foreground"><Clock3 size={13} /><select aria-label="统计时间范围" value={days} onChange={(event) => { setDays(Number(event.target.value)); setSkip(0); }} className="bg-transparent outline-none"><option value={7}>最近 7 天</option><option value={14}>最近 14 天</option><option value={30}>最近 30 天</option></select></label>}
        <button onClick={refresh} disabled={loading} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"><RefreshCw size={13} className={loading ? "animate-spin" : ""} />刷新</button>
      </div>
    </div>

    {ADMIN_SUPERSEDED[section] ? <div role="note" className="mt-5 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
      <Info size={14} />此入口已并入 <Link href={ADMIN_SUPERSEDED[section].canonical} className="font-medium text-primary hover:underline">{ADMIN_SUPERSEDED[section].label}</Link>；本页保留为兼容视图，不再出现在导航中。
    </div> : null}

    {authStatus > 0 ? <section className="mt-8 rounded-xl border border-amber-500/25 bg-amber-500/5 p-8 text-center">
      <ShieldCheck size={22} className="mx-auto text-amber-600 dark:text-amber-300" />
      <h2 className="mt-3 text-sm font-semibold">会话已失效</h2>
      <p className="mt-1 text-xs text-muted-foreground">正在返回统一登录页；如果没有自动跳转，请重新加载。</p>
      <button onClick={refresh} className="mt-3 text-xs text-primary underline">重新加载</button>
    </section> : <>
      {error && <div role="alert" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-xs text-destructive">{error}<button onClick={refresh} className="underline">重新加载</button></div>}
      {loading && <div role="status" aria-label="正在加载后台数据" className="mt-8 space-y-6"><div className="grid grid-cols-2 gap-4 xl:grid-cols-4">{[0, 1, 2, 3].map((value) => <div key={value} className="h-28 animate-pulse rounded-xl border border-border bg-muted/60" />)}</div><div className="h-72 animate-pulse rounded-xl border border-border bg-muted/40" /></div>}
      {data && <>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4 text-[10px] text-muted-foreground">
          <span className="flex items-center gap-1.5"><span className={cn("h-1.5 w-1.5 rounded-full", data.availability === "available" ? "bg-primary" : "bg-muted-foreground")} />{data.availability === "available" ? "管理数据已接入" : data.availability === "partial" ? "部分数据可用" : "数据服务待接入"}</span>
          <span className="flex items-center gap-1.5"><Check size={11} />更新于 {display(data.generatedAt, "date")}{LIVE_SECTIONS.has(section) ? " · 每 10 秒自动刷新" : ""}</span>
        </div>
        {section === "dashboard" ? <OpsTodoPanel /> : null}
        <WindowPanel window={data.window} />
        {data.metrics.length > 0 && <section aria-label="统计指标" className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">{data.metrics.map((metric, index) => <div key={metric.label} className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between gap-3"><span className="text-xs text-muted-foreground">{metric.label}</span><span className="rounded-lg bg-accent/50 p-1.5 text-muted-foreground">{index % 3 === 0 ? <Activity size={14} /> : index % 3 === 1 ? <FileText size={14} /> : <Building2 size={14} />}</span></div>
          <p className="mt-3 text-[28px] font-semibold tracking-tight tabular-nums">{formatMetricValue(metric.value, metric.format)}</p>
          <p className="mt-2 min-h-4 text-[10px] leading-4 text-muted-foreground">{metric.hint ?? (metric.value === null ? "统计不可用（无持久化数据源）" : isDashboard ? "全量累计 · 时间范围仅作用于趋势" : "当前数据库记录")}</p>
        </div>)}</section>}

        {isDashboard && data.series && data.series.length > 0 && <section className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,2.1fr)_minmax(230px,1fr)]"><Trend series={data.series} days={days} window={data.window} /><div className="rounded-xl border border-border bg-card p-5"><h2 className="text-sm font-semibold">快捷管理</h2><p className="mt-1 text-[11px] text-muted-foreground">常用工作区</p><div className="mt-5 space-y-1">{[
          { href: "/admin/customers", label: "客户管理", caption: "档案、积分与订单", icon: Building2 },
          { href: "/admin/jobs", label: "任务与队列", caption: "运行状态与租约", icon: Activity },
          { href: "/admin/invoices", label: "开票与账单", caption: "待开票与结算", icon: FileText },
          { href: "/admin/reviews", label: "变更审批", caption: "敏感与普通提案", icon: ShieldCheck },
        ].map((item) => <Link key={item.href} href={item.href} className="flex items-center gap-3 rounded-lg py-3 hover:bg-muted"><span className="rounded-lg bg-muted p-2 text-muted-foreground"><item.icon size={15} /></span><span className="flex-1"><span className="block text-xs font-medium">{item.label}</span><span className="mt-1 block text-[10px] text-muted-foreground">{item.caption}</span></span><ArrowRight size={13} className="text-muted-foreground" /></Link>)}</div></div></section>}

        {data.notice && <div role="note" className="mt-5 flex items-start gap-2 rounded-lg border border-border bg-card/60 px-4 py-3 text-[11px] leading-5 text-muted-foreground"><Info size={14} className="mt-0.5 shrink-0" />{data.notice}</div>}

        {data.availability === "unavailable" ? <section className="mt-6 flex min-h-72 flex-col items-center justify-center rounded-xl border border-border bg-card p-8 text-center"><div className="rounded-2xl bg-muted p-4 text-muted-foreground"><Database size={25} strokeWidth={1.3} /></div><h2 className="mt-5 text-sm font-semibold">此模块尚未接入数据服务</h2><p className="mt-2 max-w-md text-xs leading-6 text-muted-foreground">{data.notice ?? "接入真实记录与权限校验后，将在这里显示管理数据。"}</p><Link href="/admin/dashboard" className="mt-5 inline-flex items-center gap-1.5 text-xs text-primary">返回平台总览<ArrowRight size={13} /></Link></section> : <section className="mt-6 overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4"><div><h2 className="text-sm font-semibold">{isDashboard ? "任务状态分布" : `${page.name}记录`}</h2><p className="mt-1 text-[10px] text-muted-foreground">共 {data.total.toLocaleString("zh-CN")} 条记录</p></div><button disabled={!data.rows.length} onClick={exportPage} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-[11px] text-muted-foreground hover:bg-muted disabled:opacity-40"><ArrowDownToLine size={12} />导出本页</button></div>
          {canFilter && !NO_SEARCH.has(section) && <form className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3" onSubmit={(event) => { event.preventDefault(); setQuery(draftQuery.trim()); setSkip(0); }}><label className="flex h-9 min-w-40 flex-1 items-center gap-2 rounded-lg border border-input px-3 text-muted-foreground"><Search size={13} /><input aria-label="搜索当前列表" placeholder={section === "organization-plans" ? "搜索组织 ID…" : "搜索名称或 ID…"} value={draftQuery} onChange={(event) => setDraftQuery(event.target.value)} maxLength={120} className="min-w-0 flex-1 bg-transparent text-xs outline-none" /></label>
            {STATUS_FILTERS[section] && <select aria-label="按状态筛选" value={status} onChange={(event) => { setStatus(event.target.value); setSkip(0); }} className="h-9 rounded-lg border border-input bg-card px-3 text-xs"><option value="">全部状态</option>{STATUS_FILTERS[section].map((value) => <option key={value} value={value}>{STATUS_NAMES[value] ?? value}</option>)}</select>}
            <button className="h-9 rounded-lg bg-secondary px-4 text-xs font-medium hover:bg-accent">查询</button>{query && <button type="button" onClick={() => { setQuery(""); setDraftQuery(""); setSkip(0); }} className="text-xs text-muted-foreground">清除</button>}
          </form>}
          <div className="overflow-x-auto"><table className="w-full min-w-[580px] text-left text-xs"><thead className="border-b border-border bg-muted/40 text-[10px] font-medium text-muted-foreground"><tr>{data.columns.map((column) => <th key={column.key} className="whitespace-nowrap px-5 py-3 font-medium">{column.label}</th>)}<th className="px-5 py-3 text-right font-medium">操作</th></tr></thead>
            <tbody>{data.rows.map((row, index) => <tr key={String(row.id ?? index)} className="border-b border-border/70 last:border-0 hover:bg-muted/20">{data.columns.map((column) => <td key={column.key} className="max-w-[240px] px-5 py-3.5">{column.format === "status" ? <Status value={row[column.key]} /> : <span title={display(row[column.key], column.format, column.key)} className={cn("block truncate", column.format === "number" || column.format === "money" ? "tabular-nums" : "")}>{display(row[column.key], column.format, column.key)}</span>}</td>)}<td className="px-5 py-3.5 text-right"><button onClick={() => { setSelected(row); requestAnimationFrame(() => detail.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })); }} className="whitespace-nowrap text-[11px] text-primary hover:underline">查看详情</button></td></tr>)}</tbody>
          </table></div>
          {data.rows.length === 0 && <div className="flex flex-col items-center gap-2 px-5 py-12 text-muted-foreground"><Search size={22} strokeWidth={1.3} /><p className="mt-1 text-xs">{query || status ? "没有符合条件的记录" : "暂无记录"}</p><p className="text-[10px]">{query || status ? "尝试调整搜索条件或状态。" : "产生真实数据后将在这里显示。"}</p></div>}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-[10px] text-muted-foreground"><label className="flex items-center gap-2">每页<select aria-label="每页条数" value={take} onChange={(event) => { setTake(Number(event.target.value)); setSkip(0); }} className="rounded border border-input bg-card px-1 py-1"><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></select>条</label><div className="flex items-center gap-4"><span>{data.total === 0 ? "0" : `${skip + 1}–${Math.min(skip + data.rows.length, data.total)}`} / {data.total}</span><button aria-label="上一页" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - take))} className="rounded border border-border p-1 disabled:opacity-30"><ChevronLeft size={14} /></button><button aria-label="下一页" disabled={skip + take >= data.total} onClick={() => setSkip(skip + take)} className="rounded border border-border p-1 disabled:opacity-30"><ChevronRight size={14} /></button></div></div>
        </section>}

        {selected && <section ref={detail} aria-label="记录详情" className="mt-5 rounded-xl border border-border bg-card p-5"><div className="mb-5 flex items-center justify-between"><h2 className="text-sm font-semibold">记录详情</h2><button aria-label="关闭详情" onClick={() => setSelected(null)} className="rounded p-1 text-muted-foreground hover:bg-muted"><X size={16} /></button></div><dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2 xl:grid-cols-3">{data.columns.map((column) => <div key={column.key}><dt className="text-[10px] text-muted-foreground">{column.label}</dt><dd className="mt-1.5 break-all text-xs leading-5">{display(selected[column.key], column.format, column.key)}</dd></div>)}</dl>{section === "users" && typeof selected.id === "string" && <Link href={`/admin/customers/${encodeURIComponent(selected.id)}`} className="mt-5 inline-flex items-center gap-1.5 text-xs text-primary">进入客户档案<ArrowRight size={13} /></Link>}</section>}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground"><span className="inline-flex items-center gap-1.5"><Database size={11} />数据来源：{data.source}</span><span>BioAgent · 平台管理</span></div>
      </>}
      {hasAccess && section === "enterprise-orgs" && <OrganizationCreatePanel onSaved={refresh} onUnauthorized={onUnauthorized} />}
      {hasAccess && namespace && <ConfigurationPanel key={namespace} namespace={namespace} onSaved={refresh} onUnauthorized={onUnauthorized} />}
      {hasAccess && section === "model-routing" && <ConfigurationPanel namespace="flags" onSaved={refresh} onUnauthorized={onUnauthorized} />}
    </>}
  </div>;
}

/**
 * 总览页的运营待办。
 *
 * 合并前这些数字只在 /ops 首页出现，平台总览看不到“有没有待处理的事”，所以
 * 运营必须先跳一次后台。现在把待办直接放在总览，和平台指标同一屏。
 */
function OpsTodoPanel() {
  const [counts, setCounts] = useState<{ invoicePending: number; feedbackPending: number; reviewsPending: number } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/ops", { cache: "no-store", signal: controller.signal })
      .then(async (response) => (response.ok ? response.json() : null))
      .then((body: { counts?: Partial<{ invoicePending: number; feedbackPending: number; reviewsPending: number }> } | null) => {
        if (controller.signal.aborted || !body?.counts) return;
        setCounts({
          invoicePending: Number(body.counts.invoicePending ?? 0),
          feedbackPending: Number(body.counts.feedbackPending ?? 0),
          reviewsPending: Number(body.counts.reviewsPending ?? 0),
        });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const items = [
    { href: "/admin/invoices", label: "待开票", value: counts?.invoicePending, caption: "开票申请与邮件登记", icon: FileText },
    { href: "/admin/feedback", label: "待处理反馈", value: counts?.feedbackPending, caption: "客户问题与建议", icon: Info },
    { href: "/admin/reviews", label: "待审变更", value: counts?.reviewsPending, caption: "AI-ops 敏感与普通提案", icon: ShieldCheck },
  ];

  return <section aria-label="运营待办" className="mt-6">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">运营待办</h2>
      <span className="text-[10px] text-muted-foreground">来自开票、反馈与变更审批队列</span>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      {items.map((item) => <Link key={item.href} href={item.href} className="group rounded-xl border border-border bg-card px-4 py-3.5 transition-colors hover:border-ring/40 hover:bg-accent/30">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">{item.label}</span>
          <item.icon size={13} className="text-muted-foreground" />
        </div>
        <div className="mt-1.5 text-2xl font-semibold tabular-nums">{item.value ?? "—"}</div>
        <div className="mt-0.5 text-[10px] text-muted-foreground">{item.caption}</div>
      </Link>)}
    </div>
  </section>;
}
