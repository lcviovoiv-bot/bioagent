"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

type NavItem = {
  href: string;
  label: string;
  match: (pathname: string, hash: string) => boolean;
};

const PRIMARY_NAV: NavItem[] = [
  {
    href: "/ops",
    label: "总览",
    match: (pathname, hash) => pathname === "/ops" && !hash,
  },
  {
    href: "/ops/customers",
    label: "客户管理",
    match: (pathname) => pathname.startsWith("/ops/customers"),
  },
  {
    href: "/ops/reviews",
    label: "变更审批",
    match: (pathname) => pathname.startsWith("/ops/reviews"),
  },
];

const SECTION_NAV: NavItem[] = [
  {
    href: "/ops#jobs",
    label: "任务",
    match: (pathname, hash) => pathname === "/ops" && hash === "#jobs",
  },
  {
    href: "/ops#invoices",
    label: "开票申请",
    match: (pathname, hash) => pathname === "/ops" && hash === "#invoices",
  },
  {
    href: "/ops#ledgers",
    label: "钱包流水",
    match: (pathname, hash) => pathname === "/ops" && hash === "#ledgers",
  },
];

function navClass(active: boolean) {
  return active
    ? "flex items-center rounded-lg bg-white px-3 py-2 text-sm font-medium text-slate-900 shadow-sm ring-1 ring-black/[0.04]"
    : "flex items-center rounded-lg px-3 py-2 text-sm text-slate-600 transition-colors hover:bg-white/70 hover:text-slate-900";
}

export function OpsShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [hash, setHash] = useState("");
  const [admin, setAdmin] = useState<string | null>(null);
  const [authed, setAuthed] = useState(false);

  useEffect(() => {
    const syncHash = () => setHash(window.location.hash);
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, [pathname]);

  useEffect(() => {
    let cancelled = false;
    async function refreshAuth() {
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
    void refreshAuth();
    const onAuth = () => void refreshAuth();
    window.addEventListener("ops-auth-changed", onAuth);
    return () => {
      cancelled = true;
      window.removeEventListener("ops-auth-changed", onAuth);
    };
  }, [pathname]);

  async function logout() {
    await fetch("/api/ops/logout", { method: "POST" });
    setAuthed(false);
    setAdmin(null);
    window.location.href = "/ops";
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#eceef1] text-slate-900 md:flex-row">
      <aside className="flex w-full shrink-0 flex-col border-b border-black/[0.06] bg-[#f3f4f6] md:sticky md:top-0 md:h-screen md:w-[22%] md:min-w-[220px] md:max-w-[280px] md:border-b-0 md:border-r">
        <div className="px-5 pb-4 pt-6">
          <Link href="/ops" className="block">
            <div className="text-lg font-semibold tracking-tight text-slate-900">智生云算</div>
            <div className="mt-0.5 text-xs font-medium uppercase tracking-[0.14em] text-slate-500">
              ops
            </div>
          </Link>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4">
          <p className="mb-1.5 px-3 text-[11px] font-medium uppercase tracking-wide text-slate-400">
            管理
          </p>
          <ul className="space-y-0.5">
            {PRIMARY_NAV.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className={navClass(item.match(pathname, hash))}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>

          <p className="mb-1.5 mt-6 px-3 text-[11px] font-medium uppercase tracking-wide text-slate-400">
            运维数据
          </p>
          <ul className="space-y-0.5">
            {SECTION_NAV.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className={navClass(item.match(pathname, hash))}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-auto border-t border-black/[0.06] px-4 py-4">
          {authed ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-slate-800">{admin}</div>
                <div className="text-[11px] text-slate-500">管理员 · zs_ops</div>
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                className="shrink-0 rounded-md px-2 py-1 text-xs text-slate-500 transition-colors hover:bg-white hover:text-slate-800"
              >
                退出
              </button>
            </div>
          ) : (
            <div className="text-xs text-slate-500">未登录</div>
          )}
          <Link
            href="/"
            className="mt-3 block text-[11px] text-slate-400 transition-colors hover:text-slate-700"
          >
            ← 返回工作台
          </Link>
        </div>
      </aside>

      <main className="min-h-screen min-w-0 flex-1 bg-white">
        <div className="mx-auto w-full max-w-5xl px-8 py-8 md:px-10 md:py-10">{children}</div>
      </main>
    </div>
  );
}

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
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {description ? (
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-500">{description}</p>
        ) : null}
      </div>
      {actions}
    </div>
  );
}
