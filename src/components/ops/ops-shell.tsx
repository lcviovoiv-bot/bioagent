"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  AppShell,
  ShellIcon,
  ShellPageHeader,
  type ShellNavGroup,
} from "@/components/layout/app-shell";

/**
 * Ops chrome built on the shared panel shell.
 *
 * This used to be a bespoke sidebar with literal palettes (bg-[#eceef1],
 * text-slate-900 …). Those were unreadable the moment the dark class landed —
 * slate-900 text on a near-black surface — and the nav had no icons, no
 * collapse and no persistence, unlike the workbench. Everything now resolves
 * through the same semantic tokens the workbench uses.
 */

const OPS_GROUPS: ShellNavGroup[] = [
  {
    id: "manage",
    label: "管理",
    items: [
      {
        id: "biomni-platform",
        label: "科研平台管理",
        href: "/ops/biomni",
        icon: <ShellIcon.overview />,
        match: (pathname) => pathname.startsWith("/ops/biomni"),
      },
      {
        id: "overview",
        label: "总览",
        href: "/ops",
        icon: <ShellIcon.overview />,
        match: (pathname) => pathname === "/ops",
      },
      {
        id: "customers",
        label: "客户管理",
        href: "/ops/customers",
        icon: <ShellIcon.users />,
        match: (pathname) => pathname.startsWith("/ops/customers"),
      },
      {
        id: "reviews",
        label: "变更审批",
        href: "/ops/reviews",
        icon: <ShellIcon.review />,
        match: (pathname) => pathname.startsWith("/ops/reviews"),
      },
      {
        id: "conversations",
        label: "用户交互",
        href: "/ops/conversations",
        icon: <ShellIcon.chat />,
        match: (pathname) => pathname.startsWith("/ops/conversations"),
      },
      {
        id: "feedback",
        label: "问题反馈",
        href: "/ops/feedback",
        icon: <ShellIcon.feedback />,
        match: (pathname) => pathname.startsWith("/ops/feedback"),
      },
    ],
  },
  {
    id: "ops-data",
    label: "运维数据",
    items: [
      {
        id: "jobs",
        label: "任务",
        href: "/ops/jobs",
        icon: <ShellIcon.tasks />,
        match: (pathname) => pathname.startsWith("/ops/jobs"),
      },
      {
        id: "invoices",
        label: "开票申请",
        href: "/ops/invoices",
        icon: <ShellIcon.invoice />,
        match: (pathname) => pathname.startsWith("/ops/invoices"),
      },
      {
        id: "ledgers",
        label: "钱包流水",
        href: "/ops/ledgers",
        icon: <ShellIcon.wallet />,
        match: (pathname) => pathname.startsWith("/ops/ledgers"),
      },
    ],
  },
];

function OpsFooter({
  authed,
  admin,
  onLogout,
}: {
  authed: boolean;
  admin: string | null;
  onLogout: () => void;
}) {
  if (!authed) {
    return (
      <div className="px-2 py-1 text-[11px] text-muted-foreground">未登录</div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-2 px-2 py-1">
      <div className="min-w-0">
        <div className="truncate text-xs font-medium text-sidebar-foreground">{admin}</div>
        <div className="text-[11px] text-muted-foreground">管理员 · zs_ops</div>
      </div>
      <button
        type="button"
        onClick={onLogout}
        title="退出"
        className="pressable shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
      >
        <ShellIcon.logout />
      </button>
    </div>
  );
}

export function OpsShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [admin, setAdmin] = useState<string | null>(null);
  const [authed, setAuthed] = useState(false);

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
    <AppShell
      brand={{ title: "智生云算", subtitle: "ops", href: "/ops" }}
      groups={OPS_GROUPS}
      footer={<OpsFooter authed={authed} admin={admin} onLogout={() => void logout()} />}
      homeHref="/workbench"
      storageKey="ops-shell-collapsed"
    >
      {children}
    </AppShell>
  );
}

/**
 * Page heading for ops routes. Thin re-export of the shared header so pages
 * keep their existing import while inheriting token colours.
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
  return <ShellPageHeader title={title} description={description} actions={actions} />;
}
