"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { BrandMark } from "@/components/brand/brand-mark";

/**
 * Shared panel shell.
 *
 * WorkBuddy-style three-region layout: a far-left activity rail that switches
 * the top-level module, a contextual content region, and an optional trailing
 * rail. The rail collapses to icons-only so the content keeps the width, which
 * matters here because ops pages are mostly wide data tables.
 *
 * Everything resolves through semantic tokens (bg-sidebar / text-muted-foreground
 * / border-border …) rather than literal palettes, so light and dark stay
 * consistent with the workbench. The previous ops shell hardcoded `slate-*`,
 * which rendered dark-on-dark text once the dark class was applied.
 */

/* Inline stroke icons — 1.5px stroke + currentColor, matching the app's line-icon set. */
export const ShellIcon = {
  overview: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="2.5" width="5" height="5" rx="1.2" />
      <rect x="9" y="2.5" width="5" height="5" rx="1.2" />
      <rect x="2" y="9" width="5" height="5" rx="1.2" />
      <rect x="9" y="9" width="5" height="5" rx="1.2" />
    </svg>
  ),
  users: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6" cy="5.5" r="2.5" />
      <path d="M1.5 13.5c0-2.2 2-3.5 4.5-3.5s4.5 1.3 4.5 3.5" />
      <path d="M11 5.2a2 2 0 0 1 0 3.9M12.5 13.5c-.4-1.6-1.2-2.6-2.4-3.2" />
    </svg>
  ),
  review: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 1.8 9.7 5.4l4 .5-2.9 2.8.7 4-3.5-1.9-3.5 1.9.7-4L2.3 5.9l4-.5z" />
    </svg>
  ),
  chat: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13.5 8.2c0 2.4-2.5 4.3-5.5 4.3-.7 0-1.4-.1-2-.3L2.8 13.6l.9-2.5A4.2 4.2 0 0 1 2.5 8.2C2.5 5.8 5 3.9 8 3.9s5.5 1.9 5.5 4.3z" />
      <path d="M6 7.4h4M6 9.4h2.5" />
    </svg>
  ),
  feedback: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13.5 8.2c0 2.4-2.5 4.3-5.5 4.3-.7 0-1.4-.1-2-.3L2.8 13.6l.9-2.5A4.2 4.2 0 0 1 2.5 8.2C2.5 5.8 5 3.9 8 3.9s5.5 1.9 5.5 4.3z" />
      <path d="M8 5.9v2.6M8 10.3h.01" />
    </svg>
  ),
  tasks: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M5 6.5h6M5 9.5h4" />
    </svg>
  ),
  invoice: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 2h9v12l-2.2-1.4L8 14l-2.3-1.4L3.5 14z" />
      <path d="M6 5.5h4M6 8h4" />
    </svg>
  ),
  wallet: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3.5" width="12" height="9" rx="2" />
      <path d="M2 6.5h12M10.5 9.5h1.5" />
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
  chevD: () => (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4 6 4 4 4-4" />
    </svg>
  ),
  home: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 7 8 2.5 13.5 7v6.5h-11z" />
      <path d="M6.5 13.5V9h3v4.5" />
    </svg>
  ),
  logout: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6.5 14H3.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h3" />
      <path d="M10.5 11 14 8l-3.5-3M14 8H6.5" />
    </svg>
  ),
};

export type ShellNavItem = {
  id: string;
  label: string;
  href: string;
  icon?: ReactNode;
  /** Override active detection; defaults to exact-then-prefix match on href. */
  match?: (pathname: string) => boolean;
  /** Trailing count or status chip. Hidden while the rail is collapsed. */
  badge?: ReactNode;
};

export type ShellNavGroup = {
  id: string;
  label: string;
  items: ShellNavItem[];
  defaultOpen?: boolean;
};

export type AppShellProps = {
  brand: { title: string; subtitle?: string; href?: string };
  groups: ShellNavGroup[];
  /** Bottom of the rail — account block, logout, back-links. */
  footer?: ReactNode;
  /** Trailing link rendered first in the rail footer (e.g. 返回工作台). */
  homeHref?: string;
  /** Persist the collapsed state under this localStorage key. */
  storageKey?: string;
  /** Content width cap. Tables need `wide`. */
  contentWidth?: "reading" | "wide";
  children: ReactNode;
};

function defaultMatch(href: string, pathname: string): boolean {
  if (href === pathname) return true;
  // Avoid treating "/ops" as active on every "/ops/child" route.
  return href.endsWith("/") ? false : pathname.startsWith(`${href}/`);
}

export function AppShell({
  brand,
  groups,
  footer,
  homeHref,
  storageKey,
  contentWidth = "reading",
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  // Read persisted state after mount — touching localStorage during render
  // would desync hydration between server and client.
  useEffect(() => {
    if (!storageKey) return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw === "1") setCollapsed(true);
      else if (raw === "0") setCollapsed(false);
    } catch {
      /* private mode / disabled storage: fall back to the default */
    }
  }, [storageKey]);

  const toggle = useCallback(() => setCollapsed((v) => !v), []);

  const persist = useCallback(
    (next: boolean) => {
      if (!storageKey) return;
      try {
        window.localStorage.setItem(storageKey, next ? "1" : "0");
      } catch {
        /* non-fatal */
      }
    },
    [storageKey],
  );

  const apply = useCallback(() => {
    setCollapsed((v) => {
      persist(!v);
      return !v;
    });
  }, [persist]);

  // Ctrl/Cmd+B toggles the rail, matching the workbench shortcut.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        apply();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [apply]);

  const activeCounts = (() => {
    let active = 0;
    for (const g of groups) for (const it of g.items) if (it.match?.(pathname) ?? defaultMatch(it.href, pathname)) active += 1;
    return active;
  })();

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* ── Rail ─────────────────────────────────────────────────────────── */}
      <aside
        className={[
          "flex shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200",
          collapsed ? "w-14" : "w-60",
        ].join(" ")}
      >
        <div
          className={[
            "flex items-center border-b border-sidebar-border",
            collapsed ? "flex-col justify-center gap-2 px-2 py-3" : "justify-between gap-2 px-3 py-3",
          ].join(" ")}
        >
          <Link
            href={brand.href || "/"}
            aria-label={brand.title}
            className={collapsed ? "inline-flex" : "flex min-w-0 items-center gap-2"}
          >
            <BrandMark size={collapsed ? 26 : 28} />
            {collapsed ? null : (
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold tracking-tight text-sidebar-foreground">
                  {brand.title}
                </span>
                {brand.subtitle ? (
                  <span className="mt-0.5 block truncate text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                    {brand.subtitle}
                  </span>
                ) : null}
              </span>
            )}
          </Link>
          <button
            type="button"
            onClick={apply}
            aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
            title={collapsed ? "展开侧栏 (Ctrl+B)" : "收起侧栏 (Ctrl+B)"}
            aria-pressed={collapsed}
            className="pressable shrink-0 rounded-md p-1 text-sidebar-foreground/60 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
          >
            {collapsed ? <ShellIcon.chevR /> : <ShellIcon.chevL />}
          </button>
        </div>

        <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 py-3">
          {groups.map((group, gi) => (
            <RailGroup
              key={group.id}
              group={group}
              collapsed={collapsed}
              pathname={pathname}
              // First group starts open so the landing section is never hidden.
              defaultOpen={group.defaultOpen ?? gi === 0}
            />
          ))}
        </nav>

        {footer ? (
          <div className="border-t border-sidebar-border px-2 py-3">
            {collapsed ? (
              <div className="flex flex-col items-center gap-1">{footer}</div>
            ) : (
              footer
            )}
            {homeHref ? (
              <Link
                href={homeHref}
                title="返回工作台"
                className={[
                  "mt-2 flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground",
                  collapsed ? "justify-center px-0" : "",
                ].join(" ")}
              >
                <ShellIcon.home />
                {collapsed ? null : <span>返回工作台</span>}
              </Link>
            ) : null}
          </div>
        ) : null}
      </aside>

      {/* ── Content ──────────────────────────────────────────────────────── */}
      <main className="min-w-0 flex-1 bg-background">
        <div
          className={[
            "mx-auto w-full px-6 py-8 md:px-8 md:py-10",
            contentWidth === "wide" ? "max-w-[1600px]" : "max-w-5xl",
          ].join(" ")}
        >
          {activeCounts === 0 ? null : null}
          {children}
        </div>
      </main>
    </div>
  );
}

/**
 * One nav section. While collapsed the whole group renders as a bare icon
 * column (no disclosure affordance — there is nothing to disclose), which is
 * what keeps the rail usable at 56px.
 */
function RailGroup({
  group,
  collapsed,
  pathname,
  defaultOpen,
}: {
  group: ShellNavGroup;
  collapsed: boolean;
  pathname: string;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const hasActive = group.items.some((it) => it.match?.(pathname) ?? defaultMatch(it.href, pathname));

  // Auto-expand when a route inside this group becomes active, so deep-linking
  // into a collapsed section never hides the current page from the nav.
  useEffect(() => {
    if (hasActive) setOpen(true);
  }, [hasActive]);

  if (collapsed) {
    return (
      <>
        <ul className="space-y-1">
          {group.items.map((item) => (
            <li key={item.id}>
              <RailLink item={item} collapsed pathname={pathname} />
            </li>
          ))}
        </ul>
        <div className="mx-2 border-t border-sidebar-border" />
      </>
    );
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mb-1 flex w-full items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
      >
        <span className={`shrink-0 transition-transform duration-150 ${open ? "rotate-0" : "-rotate-90"}`}>
          <ShellIcon.chevD />
        </span>
        <span className="truncate">{group.label}</span>
        <span className="ml-auto shrink-0 text-[10px] tabular-nums opacity-70">{group.items.length}</span>
      </button>
      {open ? (
        <ul className="space-y-0.5">
          {group.items.map((item) => (
            <li key={item.id}>
              <RailLink item={item} collapsed={false} pathname={pathname} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function RailLink({
  item,
  collapsed,
  pathname,
}: {
  item: ShellNavItem;
  collapsed: boolean;
  pathname: string;
}) {
  const active = item.match?.(pathname) ?? defaultMatch(item.href, pathname);
  const cls = [
    "pressable flex items-center rounded-lg transition-colors",
    collapsed ? "justify-center px-0 py-2" : "gap-2.5 px-2.5 py-2",
    active
      ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground ring-1 ring-sidebar-border"
      : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
  ].join(" ");

  const content = (
    <>
      {item.icon ? (
        <span className={collapsed ? "shrink-0" : "shrink-0 text-muted-foreground"}>{item.icon}</span>
      ) : null}
      {collapsed ? null : <span className="min-w-0 flex-1 truncate text-sm">{item.label}</span>}
      {collapsed || item.badge === undefined || item.badge === null ? null : (
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{item.badge}</span>
      )}
    </>
  );

  return (
    <Link href={item.href} className={cls} title={collapsed ? item.label : undefined} aria-current={active ? "page" : undefined}>
      {content}
    </Link>
  );
}

/**
 * Page heading used across ops. Kept as a separate export so pages control
 * their own copy while inheriting one consistent rhythm.
 */
export function ShellPageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        {description ? (
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
