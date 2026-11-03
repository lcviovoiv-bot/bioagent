"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { Activity, Blocks, Building2, ChevronDown, ChevronRight, CreditCard, FlaskConical, LayoutDashboard, LogOut, Menu, Moon, PanelLeftClose, Search, Settings2, ShieldCheck, X } from "lucide-react";
import { BrandMark } from "@/components/brand/brand-mark";
import { ADMIN_GROUPS, ADMIN_SECTIONS } from "@/lib/ops/biomni/admin-navigation";
import { cn } from "@/lib/utils";

const GROUP_ICONS = [LayoutDashboard, Building2, Blocks, CreditCard, Settings2, Activity];

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const current = ADMIN_SECTIONS.find((entry) => entry.href === pathname);
  const [query, setQuery] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopOpen, setDesktopOpen] = useState(true);
  const [admin, setAdmin] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const { resolvedTheme, setTheme } = useTheme();

  useEffect(() => {
    const controller = new AbortController();
    let generation = 0;
    async function session() {
      const requestGeneration = ++generation;
      try {
        const response = await fetch("/api/ops/biomni/catalog", { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!controller.signal.aborted && requestGeneration === generation) setAdmin(response.ok && typeof body.admin === "string" ? body.admin : null);
      } catch { if (!controller.signal.aborted && requestGeneration === generation) setAdmin(null); }
    }
    void session();
    const listener = () => void session();
    const revoke = () => { generation += 1; setAdmin(null); };
    window.addEventListener("ops-auth-changed", listener);
    window.addEventListener("bioagent-admin-unauthorized", revoke);
    return () => { controller.abort(); window.removeEventListener("ops-auth-changed", listener); window.removeEventListener("bioagent-admin-unauthorized", revoke); };
  }, [pathname]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault(); setDesktopOpen(true); setMobileOpen(true);
        requestAnimationFrame(() => search.current?.focus());
      }
      if (event.key === "Escape") { setQuery(""); setMobileOpen(false); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  async function logout() {
    setLogoutError("");
    try {
      const response = await fetch("/api/ops/logout", { method: "POST" });
      if (!response.ok) throw new Error();
      window.location.reload();
    } catch { setLogoutError("退出未完成，请重试。"); }
  }
  const visible = ADMIN_SECTIONS.filter((entry) => `${entry.name} ${entry.englishName} ${entry.id}`.toLowerCase().includes(query.trim().toLowerCase()));

  return <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
    <nav aria-label="后台工作区" className="hidden w-14 shrink-0 flex-col items-center border-r border-border bg-[var(--rail)] py-5 lg:flex">
      <Link href="/admin/dashboard" aria-label="BioAgent 管理后台"><BrandMark size={30} /></Link>
      <div className="mt-8 flex flex-1 flex-col gap-3">{ADMIN_GROUPS.map((group, index) => {
        const Icon = GROUP_ICONS[index];
        const active = current?.group === group;
        return <Link key={group} href={ADMIN_SECTIONS.find((entry) => entry.group === group)!.href} title={group} aria-label={group}
          className={cn("flex h-9 w-9 items-center justify-center rounded-xl transition-colors", active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}><Icon size={18} strokeWidth={1.6} /></Link>;
      })}</div>
      <Link href="/workbench" title="返回工作台" aria-label="返回工作台" className="rounded-xl p-2.5 text-muted-foreground hover:bg-accent"><FlaskConical size={18} /></Link>
    </nav>

    {mobileOpen && <button aria-label="关闭导航遮罩" onClick={() => setMobileOpen(false)} className="fixed inset-0 z-40 bg-black/30 lg:hidden" />}
    <aside aria-label="后台导航" className={cn("inset-y-0 left-0 z-50 w-[248px] shrink-0 flex-col border-r border-border bg-sidebar lg:static lg:z-auto", mobileOpen ? "fixed flex" : "hidden", desktopOpen ? "lg:flex" : "lg:hidden")}>
      <div className="flex h-20 shrink-0 items-center justify-between px-5">
        <Link href="/admin/dashboard" onClick={() => setMobileOpen(false)} className="flex flex-col gap-1">
          <span className="font-heading text-xl font-semibold tracking-tight">BioAgent<span className="ml-2 rounded border border-border px-1.5 py-0.5 align-middle text-[9px] font-medium tracking-widest text-muted-foreground">ADMIN</span></span>
          <span className="text-[11px] text-muted-foreground">科研平台 · 管理控制台</span>
        </Link>
        <button aria-label="关闭导航" onClick={() => setMobileOpen(false)} className="rounded p-1.5 lg:hidden"><X size={17} /></button>
      </div>
      <div className="px-3 pb-4"><label className="flex h-9 items-center gap-2 rounded-lg border border-border bg-background/70 px-3 text-muted-foreground">
        <Search size={14} /><input ref={search} aria-label="搜索后台模块" placeholder="搜索模块…" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-xs outline-none" />
        <kbd className="rounded border border-border px-1 text-[9px]">⌘ K</kbd>
      </label></div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-4" aria-label="管理模块">
        {ADMIN_GROUPS.map((group) => {
          const entries = visible.filter((entry) => entry.group === group);
          if (!entries.length) return null;
          return <details key={group} open className="group mb-3">
            <summary className="mb-1 flex cursor-pointer list-none items-center justify-between px-2 py-1.5 text-[11px] font-medium tracking-wide text-muted-foreground">{group}<ChevronDown size={12} className="transition-transform group-open:rotate-0 -rotate-90" /></summary>
            <div className="space-y-0.5">{entries.map((entry) => <Link key={entry.id} href={entry.href} onClick={() => setMobileOpen(false)} aria-current={pathname === entry.href ? "page" : undefined}
              className={cn("flex min-h-9 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13px] transition-colors", pathname === entry.href ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}>
              <span className="truncate">{entry.name}</span>{pathname === entry.href && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
            </Link>)}</div>
          </details>;
        })}
        {visible.length === 0 && <p className="px-2 py-6 text-[13px] text-muted-foreground">没有匹配的模块。</p>}
      </nav>
      <div className="shrink-0 border-t border-border p-3">
        <Link href="/ops/invoices" className="mb-2 flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-accent">开票申请与邮件登记<ChevronRight size={12} className="ml-auto" /></Link>
        <Link href="/ops" className="mb-3 flex items-center gap-2 rounded-lg px-2 py-2 text-xs text-muted-foreground hover:bg-accent"><Settings2 size={14} />运维与客户服务<ChevronRight size={12} className="ml-auto" /></Link>
        <div className="flex items-center gap-2 px-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">{admin ? admin.slice(0, 2).toUpperCase() : "BA"}</span>
          <div className="min-w-0 flex-1"><p className="truncate text-xs font-medium">{admin ?? "管理员会话"}</p><p className="mt-0.5 text-[10px] text-muted-foreground">{admin ? "平台超级管理员" : "请登录后访问数据"}</p></div>
          {admin && <button title="退出登录" aria-label="退出登录" onClick={logout} className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent"><LogOut size={14} /></button>}
        </div>
        {logoutError && <p role="alert" className="mt-2 text-xs text-destructive">{logoutError}</p>}
      </div>
    </aside>

    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-4 md:px-7">
        <div className="flex min-w-0 items-center gap-3">
          <button aria-label="展开后台导航" onClick={() => setMobileOpen(true)} className="rounded-lg p-1.5 hover:bg-muted lg:hidden"><Menu size={17} /></button>
          <button aria-label={desktopOpen ? "收起后台导航" : "展开后台导航"} onClick={() => setDesktopOpen(!desktopOpen)} className="hidden rounded-lg p-1.5 text-muted-foreground hover:bg-muted lg:block"><PanelLeftClose size={16} /></button>
          <span className="hidden text-xs text-muted-foreground sm:inline">平台管理</span><ChevronRight size={12} className="hidden text-muted-foreground sm:inline" /><span className="truncate text-xs font-medium">{current?.name ?? "管理后台"}</span>
        </div>
        <div className="flex shrink-0 items-center gap-3"><span className="hidden items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-[10px] text-muted-foreground sm:inline-flex"><ShieldCheck size={12} />平台权限</span>
          <button aria-label="切换明暗主题" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")} className="rounded-lg p-2 text-muted-foreground hover:bg-muted"><Moon size={15} /></button>
          <Link href="/workbench" className="text-xs text-muted-foreground hover:text-foreground">工作台 ↗</Link>
        </div>
      </header>
      <div id="admin-content" className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  </div>;
}
