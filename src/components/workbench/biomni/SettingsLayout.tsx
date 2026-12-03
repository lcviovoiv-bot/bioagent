"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  CalendarClock,
  CreditCard,
  Database,
  FolderKanban,
  Palette,
  Plug,
  Shield,
  User,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n, T } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/messages";

/* 复刻 /settings：左侧分组导航（三个分组，顺序与官网一致） */

type NavItem = { href: string; labelKey: MessageKey; icon: React.ElementType; section?: string };

const GROUPS: { titleKey: MessageKey; items: NavItem[] }[] = [
  {
    titleKey: "settings.account",
    items: [{ href: "/settings?section=profile", labelKey: "settings.profile", icon: User, section: "profile" }],
  },
  {
    titleKey: "settings.workspace",
    items: [
      {
        href: "/settings?section=personalization",
        labelKey: "settings.personalization",
        icon: Palette,
        section: "personalization",
      },
      { href: "/settings?section=projects", labelKey: "settings.projects", icon: FolderKanban, section: "projects" },
      { href: "/settings?section=team", labelKey: "settings.team", icon: Users, section: "team" },
      { href: "/settings?section=billing", labelKey: "settings.usage", icon: CreditCard, section: "billing" },
      {
        href: "/settings?section=scheduled",
        labelKey: "settings.scheduledTasks",
        icon: CalendarClock,
        section: "scheduled",
      },
    ],
  },
  {
    titleKey: "settings.data",
    items: [
      { href: "/settings?section=connectors", labelKey: "settings.connectors", icon: Plug, section: "connectors" },
      { href: "/settings?section=integrations", labelKey: "settings.integrations", icon: Database, section: "integrations" },
      { href: "/settings?section=privacy", labelKey: "settings.privacy", icon: Shield, section: "privacy" },
    ],
  },
];

export function SettingsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "";
  const searchParams = useSearchParams();
  const { t } = useI18n();
  const rawSection = searchParams.get("section") || (pathname === "/settings" ? "billing" : "");
  const querySection =
    rawSection === "preferences"
      ? "personalization"
      : rawSection === "organization"
        ? "team"
        : rawSection;
  const isActive = (item: NavItem) => {
    if (item.section) {
      if (pathname === "/settings") return querySection === item.section;
      return pathname === item.href ||
        (item.section === "billing" && pathname === "/settings") ||
        pathname === `/workbench/settings/${item.section}`;
    }
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="w-full max-w-[1320px] px-2.5 py-12">
        <div className="mb-8">
          <h1 className="text-3xl font-semibold tracking-tight">{t("settings.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("settings.subtitle")}</p>
        </div>

        <div className="flex gap-8">
          <nav className="w-64 shrink-0">
            {GROUPS.map((g, gi) => (
              <div key={g.titleKey} className={gi > 0 ? "mt-4" : undefined}>
                <h2 className="px-3 pb-1.5 font-sans text-xs font-semibold text-muted-foreground">
                  {t(g.titleKey)}
                </h2>
                <ul className="space-y-1">
                  {g.items.map((it) => {
                    const Icon = it.icon;
                    const active = isActive(it);
                    return (
                      <li key={it.href}>
                        <Link
                          href={it.href}
                          className={cn(
                            "flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                            active
                              ? "bg-primary/15 text-foreground"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground",
                          )}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="flex-1 text-left">{t(it.labelKey)}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>

          <div className="min-w-0 flex-1 space-y-6">
            {children}
            <BuildInfoFooter />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 版本 / 构建号页脚。
 *
 * 以前 VERSION 与 .next/BUILD_ID 只存在于源码与部署目录里，用户和运维都无法在
 * 站内确认当前线上到底跑的是哪个构建。
 */
function BuildInfoFooter() {
  const [info, setInfo] = useState<{ version: string; buildId: string } | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/about", { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as { version?: string; buildId?: string };
        if (alive) {
          setInfo({ version: body.version || "unknown", buildId: body.buildId || "unknown" });
        }
      } catch {
        /* 版本信息取不到就不显示，不影响设置页 */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  if (!info) return null;
  return (
    <p
      className="pt-4 text-xs text-muted-foreground"
      data-testid="settings-build-info"
      title={`构建 ${info.buildId}`}
    >
      <T>{"版本"}</T><span className="font-mono">{info.version}</span>
      <span className="px-1.5">·</span>
      <T>{"构建"}</T><span className="font-mono">{info.buildId}</span>
    </p>
  );
}

/* 设置里的卡片 —— 头部标题/描述 + 内容区，官网全是这一种 */

export function SettingsCard({
  title,
  description,
  icon,
  headExtra,
  children,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  headExtra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border bg-card text-card-foreground shadow-sm">
      <div className="flex flex-col space-y-1.5 p-6">
        <div className="flex items-center justify-between gap-3">
          <div
            className={cn(
              "font-semibold tracking-tight text-lg",
              icon && "flex items-center gap-2",
            )}
          >
            {icon}
            {title}
          </div>
          {headExtra}
        </div>
        {description && <div className="text-sm text-muted-foreground">{description}</div>}
      </div>
      <div className="p-6 pt-0">{children}</div>
    </div>
  );
}

/* 开关 —— 官网的 role=switch 尺寸 h-6 w-11、滑块 h-5 w-5 */

export function SettingsSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        checked ? "bg-primary" : "bg-[#E5E7EB]",
      )}
    >
      <span
        className={cn(
          "pointer-events-none block h-5 w-5 rounded-full bg-background shadow-sm ring-0 transition-transform",
          checked ? "translate-x-5" : "translate-x-0",
        )}
      />
    </button>
  );
}

/* 分段选择（Python/R/Any、PNG/SVG/Any、经典/现代） */

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex gap-1.5 rounded-lg bg-[#F9FAFB] p-1">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-all",
              o.hint && "flex-col gap-0.5 py-2",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="flex items-center gap-1.5">
              {active && <CheckMark />}
              {o.label}
            </span>
            {o.hint && (
              <span
                className={cn(
                  "text-[11px] font-normal",
                  active ? "text-primary-foreground/70" : "text-muted-foreground/70",
                )}
              >
                {o.hint}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function CheckMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-3.5 w-3.5"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}
