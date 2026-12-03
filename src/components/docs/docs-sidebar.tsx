"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Atom,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  Cpu,
  Database,
  FlaskConical,
  Globe,
  MessageCircle,
  MessageSquare,
  Shield,
  Sparkles,
  Users,
} from "lucide-react";
import {
  DOC_NAV_TABS,
  canonicalDocSlug,
  findDoc,
  type DocHttpMethod,
  type DocLang,
  type DocNavIconName,
  type DocNavSubgroup,
  type DocsTab,
} from "@/lib/docs/manifest";
import { docsHref } from "@/lib/runtime/docs-href";
import { cn } from "@/lib/utils";

function SubgroupIcon({ name }: { name?: DocNavIconName }) {
  const cls = "h-4 w-4 shrink-0 text-[var(--docs-ink-subtle)]";
  switch (name) {
    case "message-square":
      return <MessageSquare className={cls} strokeWidth={1.7} aria-hidden="true" />;
    case "database":
      return <Database className={cls} strokeWidth={1.7} aria-hidden="true" />;
    case "atom":
      return <Atom className={cls} strokeWidth={1.7} aria-hidden="true" />;
    case "sparkles":
      return <Sparkles className={cls} strokeWidth={1.7} aria-hidden="true" />;
    case "cpu":
      return <Cpu className={cls} strokeWidth={1.7} aria-hidden="true" />;
    case "users":
      return <Users className={cls} strokeWidth={1.7} aria-hidden="true" />;
    case "user-circle":
      return <CircleUserRound className={cls} strokeWidth={1.7} aria-hidden="true" />;
    case "shield":
      return <Shield className={cls} strokeWidth={1.7} aria-hidden="true" />;
    case "flask-conical":
      return <FlaskConical className={cls} strokeWidth={1.7} aria-hidden="true" />;
    default:
      return null;
  }
}

const METHOD_PILL: Record<DocHttpMethod, string> = {
  GET: "bg-[#EDF3FE] text-[#2E4780]",
  POST: "bg-[#ECFDF5] text-[#047857]",
  PUT: "bg-[#F8FBFF] text-[#466CC1]",
  PATCH: "bg-[#F8FBFF] text-[#466CC1]",
  DELETE: "bg-[#FEF2F2] text-[#DC2626]",
};

function subgroupContainsSlug(sub: DocNavSubgroup, activeSlug?: string): boolean {
  if (!activeSlug) return false;
  if (sub.slugs.includes(activeSlug)) return true;
  return Boolean(sub.children?.some((child) => subgroupContainsSlug(child, activeSlug)));
}

function collectActiveSubgroupIds(tab: DocsTab, activeSlug?: string): string[] {
  const groups = DOC_NAV_TABS[tab] ?? [];
  const ids: string[] = [];
  const walk = (sub: DocNavSubgroup) => {
    if (subgroupContainsSlug(sub, activeSlug)) {
      ids.push(sub.id);
      sub.children?.forEach(walk);
    }
  };
  for (const g of groups) {
    g.subgroups?.forEach(walk);
  }
  return ids;
}

function SidebarLinkRow({
  slug,
  lang,
  docsBase,
  activeSlug,
  nested = false,
}: {
  slug: string;
  lang: DocLang;
  docsBase: string;
  activeSlug?: string;
  nested?: boolean;
}) {
  const item = findDoc(slug);
  if (!item) return null;
  const active = activeSlug === item.slug;
  const label = item.navLabel?.[lang] ?? item.title[lang];

  return (
    <li>
      <Link
        href={docsHref(docsBase, item.slug)}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-center gap-2 px-3 py-1.5 text-[13.5px] leading-[1.35] transition-colors",
          nested ? "rounded-[6px]" : "rounded-lg",
          active
            ? "rounded-[6px] bg-[var(--docs-accent-soft)] font-medium text-[var(--docs-accent-ink)]"
            : "text-[var(--docs-ink-muted)] hover:bg-[var(--docs-muted)] hover:text-[var(--docs-ink)]",
        )}
      >
        {item.method ? (
          <span
            className={cn(
              "inline-flex w-9 shrink-0 items-center justify-center rounded px-1 py-0.5 font-mono text-[10px] font-semibold leading-none",
              METHOD_PILL[item.method],
            )}
          >
            {item.method === "DELETE" ? "DEL" : item.method}
          </span>
        ) : null}
        <span className="truncate">{label}</span>
      </Link>
    </li>
  );
}

function CollapsibleSubgroup({
  subgroup,
  lang,
  docsBase,
  activeSlug,
  openIds,
  onToggle,
  depth = 0,
}: {
  subgroup: DocNavSubgroup;
  lang: DocLang;
  docsBase: string;
  activeSlug?: string;
  openIds: Set<string>;
  onToggle: (id: string) => void;
  depth?: number;
}) {
  const isOpen = openIds.has(subgroup.id);
  const containsActive = subgroupContainsSlug(subgroup, activeSlug);

  return (
    <li>
      <button
        type="button"
        onClick={() => onToggle(subgroup.id)}
        aria-expanded={isOpen}
        className={cn(
          "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13.5px] leading-[1.35] transition-colors hover:bg-[var(--docs-muted)]",
          containsActive
            ? "font-medium text-[var(--docs-ink)]"
            : "text-[var(--docs-ink-muted)] hover:text-[var(--docs-ink)]",
        )}
      >
        <SubgroupIcon name={subgroup.icon} />
        <span className="flex-1 truncate">{subgroup.title[lang]}</span>
        {subgroup.badge ? (
          <span className="rounded bg-[var(--docs-muted)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--docs-ink-muted)]">
            {subgroup.badge[lang]}
          </span>
        ) : null}
        {isOpen ? (
          <ChevronDown
            className="h-3.5 w-3.5 shrink-0 text-[var(--docs-ink-subtle)]"
            strokeWidth={1.8}
            aria-hidden="true"
          />
        ) : (
          <ChevronRight
            className="h-3.5 w-3.5 shrink-0 text-[var(--docs-ink-subtle)]"
            strokeWidth={1.8}
            aria-hidden="true"
          />
        )}
      </button>

      {isOpen ? (
        <ul
          className={cn(
            "mt-1 space-y-0.5 border-l border-[var(--docs-guide)] pl-2.5",
            depth === 0 ? "ml-4" : "ml-3",
          )}
        >
          {subgroup.slugs.map((slug) => (
            <SidebarLinkRow
              key={slug}
              slug={slug}
              lang={lang}
              docsBase={docsBase}
              activeSlug={activeSlug}
              nested
            />
          ))}
          {subgroup.children?.map((child) => (
            <CollapsibleSubgroup
              key={child.id}
              subgroup={child}
              lang={lang}
              docsBase={docsBase}
              activeSlug={activeSlug}
              openIds={openIds}
              onToggle={onToggle}
              depth={depth + 1}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function DocsSidebar({
  lang,
  docsBase = "/docs",
  activeTab,
  activeSlug,
}: {
  lang: DocLang;
  docsBase?: string;
  activeTab: DocsTab;
  activeSlug?: string;
}) {
  const canonicalActive = activeSlug ? canonicalDocSlug(activeSlug) : undefined;

  const autoExpanded = useMemo(
    () => collectActiveSubgroupIds(activeTab, canonicalActive),
    [activeTab, canonicalActive],
  );

  // User-toggled overrides merged with active-path auto expansion
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  const openIds = useMemo(() => {
    const set = new Set<string>(autoExpanded);
    for (const [id, isOpen] of Object.entries(toggled)) {
      if (isOpen) set.add(id);
      else set.delete(id);
    }
    return set;
  }, [autoExpanded, toggled]);

  const handleToggle = (id: string) => {
    setToggled((prev) => ({ ...prev, [id]: !openIds.has(id) }));
  };

  const groups = DOC_NAV_TABS[activeTab] ?? [];

  return (
    <div className="space-y-6">
      {/* Top utility links matching the Help Center sidebar header */}
      <div className="space-y-1">
        <Link
          href={docsHref(docsBase, "support/customer-support")}
          className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] text-[var(--docs-ink-muted)] transition-colors hover:bg-[var(--docs-muted)] hover:text-[var(--docs-ink)]"
        >
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--docs-muted)] text-[var(--docs-ink-subtle)]">
            <MessageCircle className="h-3 w-3" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <span>{lang === "zh" ? "社区与支持" : "Community"}</span>
        </Link>
        <Link
          href="/"
          className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] text-[var(--docs-ink-muted)] transition-colors hover:bg-[var(--docs-muted)] hover:text-[var(--docs-ink)]"
        >
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--docs-muted)] text-[var(--docs-ink-subtle)]">
            <Globe className="h-3 w-3" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <span>bioagent.cloud</span>
        </Link>
      </div>

      {/* Tab-isolated navigation tree */}
      <div className="space-y-6">
        {groups.map((group) => (
          <div key={group.id}>
            {group.title ? (
              <p className="docs-mono-label mb-2 px-2.5">{group.title[lang]}</p>
            ) : null}
            {group.slugs ? (
              <ul className="space-y-0.5">
                {group.slugs.map((slug) => (
                  <SidebarLinkRow
                    key={slug}
                    slug={slug}
                    lang={lang}
                    docsBase={docsBase}
                    activeSlug={canonicalActive}
                  />
                ))}
              </ul>
            ) : null}
            {group.subgroups ? (
              <ul className="space-y-1">
                {group.subgroups.map((subgroup) => (
                  <CollapsibleSubgroup
                    key={subgroup.id}
                    subgroup={subgroup}
                    lang={lang}
                    docsBase={docsBase}
                    activeSlug={canonicalActive}
                    openIds={openIds}
                    onToggle={handleToggle}
                  />
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
