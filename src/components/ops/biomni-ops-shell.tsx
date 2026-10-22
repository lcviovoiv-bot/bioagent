"use client";

import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CheckCheck,
  ChevronDown,
  FlaskConical,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MessageSquareWarning,
  MessagesSquare,
  PanelLeft,
  ReceiptText,
  Search,
  Users,
  Wallet,
} from "lucide-react";
import { IconButton, SectionBar, useDragWidth } from "@/components/workbench/biomni/shell";
import { BrandMark } from "@/components/brand/brand-mark";
import { cn } from "@/lib/utils";

/**
 * 运营后台外壳 —— 与 biomni 工作台同一套壳体：
 * 60px 图标栏 → 可拖拽侧栏（品牌 / 搜索 / 分组导航）→ h-14 顶栏 + 内容区。
 *
 * 原来的 AppShell 是另一套（左侧宽栏 + 顶部大标题），与复刻后的
 * /workbench 视觉断层明显，所以后台单独走这一套，令牌与类名保持一致。
 */

type OpsItem = {
  href: string;
  label: string;
  icon: ReactNode;
  exact?: boolean;
};

type OpsGroup = {
  id: string;
  label: string;
  items: OpsItem[];
};

const GROUPS: OpsGroup[] = [
  {
    id: "manage",
    label: "管理",
    items: [
      { href: "/ops", label: "总览", icon: <LayoutDashboard className="h-3.5 w-3.5" />, exact: true },
      {
        href: "/admin/dashboard",
        label: "平台管理后台",
        icon: <FlaskConical className="h-3.5 w-3.5" />,
      },
      { href: "/ops/customers", label: "客户管理", icon: <Users className="h-3.5 w-3.5" /> },
      { href: "/ops/reviews", label: "变更审批", icon: <CheckCheck className="h-3.5 w-3.5" /> },
      {
        href: "/ops/conversations",
        label: "用户交互",
        icon: <MessagesSquare className="h-3.5 w-3.5" />,
      },
      {
        href: "/ops/feedback",
        label: "问题反馈",
        icon: <MessageSquareWarning className="h-3.5 w-3.5" />,
      },
    ],
  },
  {
    id: "data",
    label: "运维数据",
    items: [
      { href: "/ops/jobs", label: "任务", icon: <ListChecks className="h-3.5 w-3.5" /> },
      { href: "/ops/invoices", label: "开票申请", icon: <ReceiptText className="h-3.5 w-3.5" /> },
      { href: "/ops/ledgers", label: "钱包流水", icon: <Wallet className="h-3.5 w-3.5" /> },
    ],
  },
];

const ALL_ITEMS: OpsItem[] = GROUPS.flatMap((g) => g.items);

function isActive(item: OpsItem, pathname: string): boolean {
  if (item.exact) return pathname === item.href;
  if (item.href === "/ops") return false;
  return pathname === item.href || pathname.startsWith(item.href + "/");
}

export function BioAgentOpsShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "";
  const [admin, setAdmin] = useState<string | null>(null);
  const [authed, setAuthed] = useState(false);
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const sidebar = useDragWidth(272, 220, 400);
  const searchRef = useRef<HTMLInputElement | null>(null);

  // Ctrl+K / ⌘K 聚焦模块搜索（与工作台同一个手势）
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.key === "Escape" && document.activeElement === searchRef.current) {
        setQuery("");
        searchRef.current?.blur();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      try {
        const res = await fetch("/api/ops");
        const json = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok) {
          setAuthed(true);
          setAdmin(typeof json.admin === "string" ? json.admin : "admin");
        } else {
          setAuthed(false);
          setAdmin(null);
        }
      } catch {
        if (!cancelled) {
          setAuthed(false);
          setAdmin(null);
        }
      }
    }
    void refresh();
    const onChange = () => void refresh();
    window.addEventListener("ops-auth-changed", onChange);
    return () => {
      cancelled = true;
      window.removeEventListener("ops-auth-changed", onChange);
    };
  }, [pathname]);

  const logout = useCallback(async () => {
    await fetch("/api/ops/logout", { method: "POST" });
    setAuthed(false);
    setAdmin(null);
    window.location.href = "/ops";
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return GROUPS;
    return GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (i) => i.label.toLowerCase().includes(q) || i.href.toLowerCase().includes(q),
      ),
    })).filter((g) => g.items.length > 0);
  }, [query]);

  const current = ALL_ITEMS.find((i) => isActive(i, pathname));

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background">
      {/* 60px 图标栏 */}
      <div className="relative z-10 flex h-screen w-[60px] shrink-0 flex-col items-center border-r border-sidebar-border bg-[var(--rail)] py-3">
        <Link href="/ops" className="mb-5 mt-2 transition-opacity hover:opacity-80" aria-label="BioAgent 运维台">
          <BrandMark size={30} />
        </Link>

        <div className="flex w-full flex-1 flex-col items-center gap-0.5">
          {GROUPS.map((g, gi) => (
            <div key={g.id} className="flex w-full flex-col items-center gap-0.5">
              {gi > 0 && <div className="my-1.5 h-px w-6 bg-black/10" />}
              {g.items.map((item) => {
                const active = isActive(item, pathname);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-label={item.label}
                    className={cn(
                      "group flex w-full flex-col items-center gap-1 py-1.5 transition-colors",
                      active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <div
                      className={cn(
                        "flex h-8 w-8 items-center justify-center rounded-full transition-colors",
                        active ? "bg-primary text-primary-foreground" : "group-hover:bg-muted",
                      )}
                    >
                      {item.icon}
                    </div>
                    <span className="max-w-[52px] truncate text-[10px] font-medium leading-none">
                      {item.label}
                    </span>
                  </Link>
                );
              })}
            </div>
          ))}
        </div>

        <div className="mt-auto flex flex-col items-center gap-2 pb-2">
          <Link
            href="/workbench"
            className="group flex w-full flex-col items-center gap-1 py-1 text-muted-foreground transition-colors hover:text-foreground"
            title="返回工作台"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-full transition-colors group-hover:bg-muted">
              <PanelLeft className="h-4 w-4" />
            </div>
            <span className="text-[10px] font-medium">工作台</span>
          </Link>
          <div
            className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-primary/70 to-primary text-[11px] font-medium text-foreground"
            title={admin || "未登录"}
          >
            {(admin || "OP").slice(0, 2).toUpperCase()}
          </div>
        </div>
      </div>

      {/* 侧栏 */}
      <div
        className="relative flex h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar shadow-2xl"
        style={{ width: sidebar.width }}
      >
        <div className="flex min-w-0 flex-shrink-0 items-center justify-between gap-2 px-4 pb-3 pt-5">
          <div className="flex min-w-0 flex-1 flex-col items-start">
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
              运维台
            </span>
            <span className="block min-w-0 truncate text-xl font-normal leading-7">智生云算</span>
          </div>
          <IconButton title="刷新会话" onClick={() => window.location.reload()}>
            <svg viewBox="0 0 24 24" fill="none" className="h-3.5 w-3.5" stroke="currentColor" strokeWidth="2">
              <path d="M3 12a9 9 0 0 1 15-6.7L21 8" strokeLinecap="round" />
              <path d="M21 3v5h-5" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M21 12a9 9 0 0 1-15 6.7L3 16" strokeLinecap="round" />
              <path d="M3 21v-5h5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </IconButton>
        </div>

        <div className="flex shrink-0 gap-2 px-3 pb-3.5">
          <div className="group flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg bg-input pl-2.5 pr-1.5 text-sm text-muted-foreground focus-within:ring-1 focus-within:ring-ring">
            <Search className="h-[15px] w-[15px] shrink-0" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索模块"
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
            />
            <kbd className="pointer-events-none flex h-[22px] items-center rounded-[5px] border border-border bg-muted px-1.5 font-mono text-[10px]">
              Ctrl K
            </kbd>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-2">
          {filtered.length === 0 && (
            <p className="px-4 py-3 text-xs text-muted-foreground">没有匹配的模块</p>
          )}
          {filtered.map((g) => (
            <div key={g.id} className="mb-1">
              <SectionBar
                title={g.label}
                collapsed={!!collapsed[g.id]}
                onToggle={() => setCollapsed((c) => ({ ...c, [g.id]: !c[g.id] }))}
                className={cn("border-t border-t-black/5", query.trim() && "hidden")}
              />
              {query.trim() && (
                <div className="flex min-h-[40px] select-none items-center border-b border-t border-t-black/5 bg-muted/50 px-3 text-sm font-medium">
                  {g.label}
                </div>
              )}
              {!collapsed[g.id] && (
                <div className="space-y-0.5 px-2 py-1">
                  {g.items.map((item) => {
                    const active = isActive(item, pathname);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={cn(
                          "flex items-center gap-2 rounded-md border-l-2 px-3 py-1.5 text-sm transition-colors",
                          active
                            ? "border-l-primary bg-accent text-foreground"
                            : "border-l-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                        )}
                      >
                        <span
                          className={cn(
                            "inline-flex h-4 w-4 shrink-0 items-center justify-center",
                            active ? "text-foreground" : "text-muted-foreground",
                          )}
                        >
                          {item.icon}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="shrink-0 border-t border-black/5 px-3 py-2.5">
          {authed ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-medium">{admin || "admin"}</div>
                <div className="truncate text-[11px] text-muted-foreground">管理员 · zs_ops</div>
              </div>
              <IconButton title="退出登录" onClick={() => void logout()}>
                <LogOut className="h-3.5 w-3.5" />
              </IconButton>
            </div>
          ) : (
            <div className="text-[11px] text-muted-foreground">未登录管理员会话</div>
          )}
        </div>

        <div
          onPointerDown={sidebar.onPointerDown}
          className="absolute bottom-0 right-0 top-0 z-10 hidden w-1 cursor-col-resize hover:bg-primary/20 md:block"
        />
      </div>

      {/* 主区 */}
      <div className="flex h-screen min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <div className="flex h-14 shrink-0 items-center justify-between border-b bg-background px-4">
          <div className="flex min-w-0 items-center gap-1">
            <Link
              href="/ops"
              className="shrink-0 text-sm font-medium transition-colors hover:text-primary"
            >
              Ops
            </Link>
            <ChevronDown className="h-3.5 w-3.5 -rotate-90 text-muted-foreground" />
            <span className="min-w-0 truncate text-sm text-muted-foreground">
              {current?.label ?? "总览"}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground">
              {authed ? `${admin || "admin"} · 独立管理员会话` : "未登录"}
            </span>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1180px] px-6 py-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

/**
 * 页面标题（内容区顶部，不再充当整页顶栏）。
 * 保留原签名，老页面无需改调用。
 */
export function OpsPageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        {description && (
          <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
