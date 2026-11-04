"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  Activity,
  BookOpenText,
  Boxes,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Cpu,
  FlaskConical,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  MessageSquareText,
  MessagesSquare,
  Moon,
  PlugZap,
  ReceiptText,
  ScrollText,
  Search,
  ShieldCheck,
  Sun,
  Users,
  Wallet,
  Workflow,
  X,
} from "lucide-react";
import { BrandMark } from "@/components/brand/brand-mark";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH, TAGLINE_ZH } from "@/lib/brand";
import {
  ADMIN_HOME,
  ADMIN_NAV_GROUPS,
  findAdminNavGroup,
  findAdminNavItem,
  searchAdminNav,
  type AdminGroupId,
  type AdminNavIcon,
} from "@/lib/admin/navigation";
import { ADMIN_SESSION_EXPIRED_EVENT } from "@/lib/admin/client";
import { cn } from "@/lib/utils";

/** 顶层导航图标；与 navigation.ts 的图标键一一对应。 */
const ICONS: Record<AdminNavIcon, typeof Activity> = {
  overview: LayoutDashboard,
  insights: Activity,
  customers: Users,
  orgs: Boxes,
  plans: Workflow,
  jobs: ListChecks,
  queue: ListChecks,
  conversations: MessagesSquare,
  feedback: MessageSquareText,
  reviews: ShieldCheck,
  tools: PlugZap,
  analytics: Activity,
  invoices: ReceiptText,
  ledgers: Wallet,
  billing: ScrollText,
  resources: BookOpenText,
  skills: FlaskConical,
  capabilities: Boxes,
  integrations: PlugZap,
  notifications: MessageSquareText,
  reports: ScrollText,
  changelogs: ScrollText,
  models: Cpu,
  routing: Workflow,
};

const GROUP_ICONS: Record<AdminGroupId, typeof Activity> = {
  overview: LayoutDashboard,
  customers: Users,
  operations: Activity,
  finance: Wallet,
  content: Boxes,
  models: Cpu,
};

type BadgeCounts = { invoicePending: number; feedbackPending: number; reviewsPending: number };
const EMPTY_BADGES: BadgeCounts = { invoicePending: 0, feedbackPending: 0, reviewsPending: 0 };

export type AdminIdentity = { username: string; role: string };

export function AdminShell({ admin, children }: { admin: AdminIdentity; children: ReactNode }) {
  const pathname = usePathname() || "/admin";
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [badges, setBadges] = useState<BadgeCounts>(EMPTY_BADGES);
  const [loggingOut, setLoggingOut] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const current = findAdminNavItem(pathname);
  const currentGroup = current ? findAdminNavGroup(current.group) : undefined;

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMobileOpen(true);
        requestAnimationFrame(() => searchRef.current?.focus());
      } else if (event.key === "Escape") {
        setQuery("");
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const onExpired = () => router.refresh();
    window.addEventListener(ADMIN_SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(ADMIN_SESSION_EXPIRED_EVENT, onExpired);
  }, [router]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/ops", { cache: "no-store", signal: controller.signal })
      .then(async (response) => (response.ok ? response.json() : null))
      .then((body: { counts?: Partial<BadgeCounts> } | null) => {
        if (controller.signal.aborted || !body?.counts) return;
        setBadges({
          invoicePending: Number(body.counts.invoicePending ?? 0),
          feedbackPending: Number(body.counts.feedbackPending ?? 0),
          reviewsPending: Number(body.counts.reviewsPending ?? 0),
        });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [pathname]);

  const results = useMemo(() => (query.trim() ? searchAdminNav(query) : []), [query]);

  async function logout() {
    setLoggingOut(true);
    try {
      await fetch("/api/ops/logout", { method: "POST" });
    } finally {
      window.location.assign("/admin");
    }
  }

  function toggleGroup(id: string) {
    setCollapsed((state) => ({ ...state, [id]: !state[id] }));
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      {mobileOpen ? (
        <button
          aria-label="关闭导航"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
        />
      ) : null}

      <aside
        aria-label="后台导航"
        className={cn(
          "z-50 flex h-dvh w-[264px] shrink-0 flex-col border-r border-border bg-sidebar",
          mobileOpen ? "fixed inset-y-0 left-0 flex" : "hidden lg:sticky lg:top-0 lg:flex",
        )}
      >
        <div className="flex h-16 shrink-0 items-center gap-2.5 px-4">
          <BrandMark size={28} />
          <Link href={ADMIN_HOME} className="min-w-0 flex-1" onClick={() => setMobileOpen(false)}>
            <span className="block truncate text-sm font-semibold leading-5">{PRODUCT_NAME_ZH}</span>
            <span className="block truncate text-[10px] text-muted-foreground">
              {PRODUCT_NAME_EN} · 管理后台
            </span>
          </Link>
          <button
            aria-label="关闭导航"
            onClick={() => setMobileOpen(false)}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent lg:hidden"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-3 pb-3">
          <label className="flex h-9 items-center gap-2 rounded-lg border border-border bg-background px-2.5 text-muted-foreground focus-within:border-ring">
            <Search size={14} className="shrink-0" />
            <input
              ref={searchRef}
              aria-label="搜索后台模块"
              placeholder="搜索模块 / 能力…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
            {query ? (
              <button aria-label="清空搜索" onClick={() => setQuery("")} className="rounded p-0.5 hover:bg-accent">
                <X size={12} />
              </button>
            ) : (
              <kbd className="rounded border border-border px-1 py-0.5 text-[9px]">⌘K</kbd>
            )}
          </label>
        </div>

        <nav aria-label="管理模块" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {query.trim() ? (
            <div className="space-y-0.5">
              <p className="px-2 py-2 text-[10px] text-muted-foreground">
                {results.length ? `找到 ${results.length} 个模块` : "没有匹配的模块"}
              </p>
              {results.map((item) => (
                <NavLink
                  key={item.id}
                  item={item}
                  active={current?.id === item.id}
                  badge={item.badge ? badges[item.badge] : 0}
                  onNavigate={() => setMobileOpen(false)}
                />
              ))}
            </div>
          ) : (
            ADMIN_NAV_GROUPS.map((group) => {
              const Icon = GROUP_ICONS[group.id];
              const isCollapsed = !!collapsed[group.id];
              return (
                <div key={group.id} className="mb-2">
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    aria-expanded={!isCollapsed}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-[11px] font-medium tracking-wide text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                  >
                    <Icon size={13} strokeWidth={1.8} />
                    <span className="flex-1 text-left">{group.label}</span>
                    <ChevronDown size={12} className={cn("transition-transform", isCollapsed && "-rotate-90")} />
                  </button>
                  {!isCollapsed ? (
                    <div className="mt-0.5 space-y-0.5">
                      {group.items.map((item) => (
                        <NavLink
                          key={item.id}
                          item={item}
                          active={current?.id === item.id}
                          badge={item.badge ? badges[item.badge] : 0}
                          onNavigate={() => setMobileOpen(false)}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </nav>

        <div className="shrink-0 border-t border-border p-3">
          <Link
            href="/workbench"
            className="mb-2 flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <FlaskConical size={13} />
            <span className="flex-1">返回用户工作台</span>
            <ChevronRight size={12} />
          </Link>
          <div className="flex items-center gap-2 rounded-lg px-2 py-1.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground">
              {admin.username.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium">{admin.username}</p>
              <p className="text-[10px] text-muted-foreground">平台超级管理员</p>
            </div>
            <button
              title="退出登录"
              aria-label="退出登录"
              disabled={loggingOut}
              onClick={() => void logout()}
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent disabled:opacity-50"
            >
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <button
              aria-label="打开后台导航"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted lg:hidden"
            >
              <Menu size={17} />
            </button>
            <span className="hidden text-xs text-muted-foreground sm:inline">管理后台</span>
            <ChevronRight size={12} className="hidden shrink-0 text-muted-foreground sm:inline" />
            {currentGroup ? (
              <>
                <span className="hidden shrink-0 text-xs text-muted-foreground md:inline">
                  {currentGroup.label}
                </span>
                <ChevronRight size={12} className="hidden shrink-0 text-muted-foreground md:inline" />
              </>
            ) : null}
            <span className="min-w-0 truncate text-xs font-medium">{current?.label ?? "总览"}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <span className="hidden items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-[10px] text-muted-foreground sm:inline-flex">
              <ShieldCheck size={11} />
              平台权限
            </span>
            <button
              aria-label="切换明暗主题"
              onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
              className="rounded-lg p-2 text-muted-foreground hover:bg-muted"
            >
              {resolvedTheme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <Link
              href="/workbench"
              className="hidden rounded-lg px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground sm:inline"
            >
              工作台 ↗
            </Link>
          </div>
        </header>

        <div id="admin-content" className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1500px] px-4 py-6 md:px-8">
            {children}
            <footer className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <CircleHelp size={11} />
                {PRODUCT_NAME_ZH} · {TAGLINE_ZH}
              </span>
              <span>
                {PRODUCT_NAME_EN} 管理后台 · 仅限平台超级管理员
              </span>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
}

function NavLink({
  item,
  active,
  badge,
  onNavigate,
}: {
  item: { id: string; label: string; href: string; icon: AdminNavIcon };
  active: boolean;
  badge: number;
  onNavigate: () => void;
}) {
  const Icon = ICONS[item.icon];
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-9 items-center gap-2 rounded-lg px-2.5 text-[13px] transition-colors",
        active
          ? "bg-accent font-medium text-accent-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
    >
      <Icon size={14} strokeWidth={1.8} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {badge > 0 ? (
        <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-primary">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
    </Link>
  );
}
