"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Copy, Loader2, Plus, Search } from "lucide-react";
import { BIOAGENT_SKILLS, SKILL_CATEGORIES } from "@/lib/biomni/skills-index";
import { categoryZh, skillDescZh, skillDisplayName, updatedZh } from "@/lib/biomni/skills-i18n";
import { isSkillEnabled } from "@/lib/biomni/skill-preferences";
import { setSkillEnabled, useDisabledSkillIds } from "@/lib/biomni/use-skill-preferences";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

/* 复刻 /skills（Skill Hub）：抬头 + 搜索 + Source 筛选行 + 卡片网格
 * 数据来自 /api/skills（Skill 表），官方 101 条只读，mine 可复制/新建。 */

type SourceId = "all" | "official" | "mine" | "team" | "community";

interface SkillItem {
  id: string;
  scope: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  tags: string[];
  readOnly: boolean;
  enabled: boolean;
  updatedAt: string;
}

interface Counts {
  official: number;
  mine: number;
  team: number;
  community: number;
  all: number;
}

const FEATURED_ORDER = [
  "clinical-trial-design-simulation",
  "clinicaltrials-landscape",
  "literature-deep-review",
  "adme-ml-modeling",
  "antibody-developability-humanization",
  "binder-antibody-design",
  "biomol-structure-prep",
  "bulk-omics-clustering",
  "bulk-rnaseq-counts-to-de-deseq2",
];

/** 官方静态清单按 slug 建索引：中文简介、Beta 与更新时间仍来自抓取数据。 */
const CATALOG_BY_SLUG = new Map(
  BIOAGENT_SKILLS.map((meta) => {
    const slug = meta.id === "phylo-create-skill" ? "bioagent-create-skill" : meta.id;
    return [slug, meta] as const;
  }),
);

export function SkillsView() {
  const { locale } = useI18n();
  const menuRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const [q, setQ] = useState("");
  const [source, setSource] = useState<SourceId>("all");
  const [category, setCategory] = useState("");
  const [catOpen, setCatOpen] = useState(false);
  const disabledSkillIds = useDisabledSkillIds();

  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [counts, setCounts] = useState<Counts>({ official: 0, mine: 0, team: 0, community: 0, all: 0 });
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/skills?scope=all", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { skills?: SkillItem[]; counts?: Counts };
      setSkills(data.skills ?? []);
      if (data.counts) setCounts(data.counts);
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copySkill = useCallback(
    async (skill: SkillItem) => {
      setBusyId(skill.id);
      setNotice("");
      try {
        const res = await fetch(`/api/skills/${encodeURIComponent(skill.id)}/duplicate`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ locale }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string; skill?: SkillItem };
        if (!res.ok) {
          setNotice(data.error ?? (locale === "en" ? "Copy failed." : "复制失败，请稍后重试。"));
          return;
        }
        setNotice(locale === "en" ? "Copied to My skills." : "已复制到「我的」技能。");
        await load();
      } catch {
        setNotice(locale === "en" ? "Copy failed." : "复制失败，请稍后重试。");
      } finally {
        setBusyId("");
      }
    },
    [locale, load],
  );

  const SOURCES: { id: SourceId; zh: string; en: string; count: number }[] = [
    { id: "all", zh: "全部", en: "All", count: counts.all },
    { id: "mine", zh: "我的", en: "Mine", count: counts.mine },
    { id: "official", zh: "智生云算", en: "BioAgent Lab", count: counts.official },
    { id: "team", zh: "团队", en: "Team", count: counts.team },
    { id: "community", zh: "社区", en: "Community", count: counts.community },
  ];

  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    const cat = category;
    return skills
      .filter((s) => {
        if (source !== "all" && s.scope !== source) return false;
        if (cat && s.category !== cat) return false;
        if (!k) return true;
        const meta = CATALOG_BY_SLUG.get(s.slug);
        const hay = [
          s.name,
          s.slug,
          s.description,
          s.category,
          meta ? skillDescZh(meta.id, meta.description) : "",
          meta ? categoryZh(s.category) : "",
          ...s.tags,
        ]
          .join("\n")
          .toLowerCase();
        return hay.includes(k);
      })
      .sort((a, b) => {
        const rank = (s: SkillItem) => {
          if (s.scope !== "official") return FEATURED_ORDER.length + 1;
          const i = FEATURED_ORDER.indexOf(s.slug);
          return i === -1 ? FEATURED_ORDER.length : i;
        };
        return rank(a) - rank(b);
      });
  }, [category, q, skills, source]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background">
          <div className="relative h-full w-full overflow-hidden">
            <div className="h-full w-full overflow-y-auto">
              <div className="mx-auto w-full max-w-[1813px] px-5 py-6 sm:px-8 lg:px-10 lg:pt-[43px] lg:pb-8 lg:translate-x-[24px]">
                {/* 抬头 */}
                <div className="mb-[53px] flex items-center gap-4">
                  <div className="flex min-w-0 flex-col">
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      {locale === "en" ? "Skill Hub" : "技能中心"}
                    </span>
                    <h1 className="truncate text-[30px] font-normal leading-tight">{locale === "en" ? "Skills" : "技能"}</h1>
                  </div>
                  <div className="flex-1" />
                  <details
                    ref={menuRef}
                    className="relative shrink-0"
                    onKeyDown={(event) => {
                      if (event.key === "Escape" && menuRef.current?.open) {
                        menuRef.current.open = false;
                        summaryRef.current?.focus();
                      }
                    }}
                  >
                    <summary
                      ref={summaryRef}
                      className="flex cursor-pointer list-none items-center justify-center gap-2 whitespace-nowrap rounded-md border border-[#D3E2FF] bg-[#DBE7FE] px-8 py-2.5 text-base font-medium text-[#0F1115] transition-colors hover:bg-[#C7D7FF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      {locale === "en" ? "New skill" : "新建技能"}
                    </summary>
                    <div className="absolute right-0 z-30 mt-1 w-64 max-w-[calc(100vw-2.5rem)] rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg">
                      <Link
                        href="/skills/new"
                        className="block rounded px-3 py-2 text-sm transition-colors hover:bg-muted"
                      >
                        {locale === "en" ? "Create manually" : "手动创建技能"}
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {locale === "en" ? "Name, description, tags, prompt" : "名称、描述、标签与提示词"}
                        </span>
                      </Link>
                      <div className="rounded px-3 py-2 text-sm text-muted-foreground">
                        <div>{locale === "en" ? "Upload skill" : "上传技能"}</div>
                        <div className="mt-0.5 text-xs">{locale === "en" ? "Not available yet" : "暂不可用"}</div>
                      </div>
                    </div>
                  </details>
                </div>

                {/* 搜索 */}
                <div className="relative mb-[64px]">
                  <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder={locale === "en" ? "Search all your skills…" : "搜索技能名称、描述、标签或分类…"}
                    aria-label={locale === "en" ? "Search skills" : "搜索技能"}
                    className="w-full rounded-full border border-border bg-background py-2.5 pl-12 pr-4 text-sm outline-none transition-colors placeholder:text-muted-foreground"
                  />
                </div>

                {/* Source 行 */}
                <div className="mb-[83px] flex flex-wrap items-center gap-3">
                  <span className="text-xs uppercase tracking-[0.14em] text-muted-foreground">
                    {locale === "en" ? "SOURCE" : "来源"}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {SOURCES.map((s) => {
                      const active = source === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setSource(s.id)}
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm transition-colors",
                            active
                              ? "border-primary text-foreground"
                              : "border-border text-muted-foreground hover:bg-muted",
                          )}
                        >
                          {locale === "en" ? s.en : s.zh}
                          <span
                            className={cn(
                              "text-xs tabular-nums",
                              active ? "text-primary" : "text-muted-foreground/70",
                            )}
                          >
                            {s.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="ml-auto flex items-center gap-2.5">
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setCatOpen((v) => !v)}
                        className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm transition-colors hover:bg-muted"
                      >
                        <span>{category ? (locale === "en" ? category : categoryZh(category)) : (locale === "en" ? "All categories" : "全部分类")}</span>
                        <ChevronDown className="h-4 w-4 opacity-50" />
                      </button>
                      {catOpen && (
                        <div className="absolute right-0 z-30 mt-1 max-h-72 w-56 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-lg">
                          <button
                            type="button"
                            onClick={() => {
                              setCategory("");
                              setCatOpen(false);
                            }}
                            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                          >
                            {locale === "en" ? "All categories" : "全部分类"}
                            {!category && <Check className="h-3.5 w-3.5" />}
                          </button>
                          {SKILL_CATEGORIES.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => {
                                setCategory(c);
                                setCatOpen(false);
                              }}
                              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                            >
                              <span className="truncate">{locale === "en" ? c : categoryZh(c)}</span>
                              {category === c && <Check className="h-3.5 w-3.5 shrink-0" />}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {notice ? (
                  <div role="status" className="mb-5 rounded-xl border border-border bg-muted px-4 py-2 text-sm">
                    {notice}
                  </div>
                ) : null}

                {/* 网格 */}
                {state === "loading" ? (
                  <div className="flex items-center gap-2 rounded-2xl border border-dashed border-border p-10 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {locale === "en" ? "Loading skills…" : "正在加载技能…"}
                  </div>
                ) : state === "error" ? (
                  <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
                    {locale === "en" ? "Skills failed to load." : "技能加载失败，请刷新重试。"}
                  </div>
                ) : list.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
                    {source === "mine"
                      ? locale === "en"
                        ? "No skills of your own yet. Copy one from BioAgent Lab or create a new skill."
                        : "还没有自己的技能。可以从智生云算复制一份，或直接新建。"
                      : locale === "en"
                        ? "No matching skills."
                        : "没有匹配的技能。"}
                  </div>
                ) : (
                  <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,460px),1fr))]">
                    <div className="contents">
                      <div className="col-span-full mb-[30px] mt-5 flex items-center gap-3 first:mt-0.5">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                          <span className="text-[11px] font-semibold">
                            {source === "mine" ? "M" : "B"}
                          </span>
                        </span>
                        <span className="text-lg">
                          {source === "mine"
                            ? locale === "en" ? "From your workspace" : "来自我的工作区"
                            : locale === "en" ? "From BioAgent Lab" : "来自智生云算"}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {locale === "en" ? `${list.length} on` : `${list.length} 个`}
                        </span>
                        <span className="h-px flex-1 bg-border" />
                      </div>

                      {list.map((s) => {
                        const meta = CATALOG_BY_SLUG.get(s.slug);
                        const enabled = isSkillEnabled(s.id, s.enabled, disabledSkillIds);
                        const href = s.scope === "official" ? `/skills/${s.slug}` : `/skills/${s.id}`;
                        const title = meta ? skillDisplayName(meta.id, meta.name) : s.name;
                        return (
                          <article
                            key={s.id}
                            className="group flex min-h-[220px] cursor-pointer flex-col rounded-[24px] border border-border bg-background p-5 text-left transition-all hover:border-primary/30"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <Link href={href}>
                                  <h3 className="truncate text-lg leading-7 hover:underline">{title}</h3>
                                </Link>
                                <div className="mt-1 flex items-center gap-2">
                                  <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                                    {locale === "en" ? s.category : categoryZh(s.category)}
                                  </p>
                                  {meta?.beta ? (
                                    <span
                                      title="This skill has not yet been fully reviewed or tested. Its behavior and outputs may change."
                                      className="rounded-full border border-[#D3E2FF] bg-[#EDF3FE] px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-[#4868B2]"
                                    >
                                      {locale === "en" ? "Beta" : "测试版"}
                                    </span>
                                  ) : null}
                                  {s.scope !== "official" ? (
                                    <span className="rounded-full border border-border px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-muted-foreground">
                                      {locale === "en" ? "Mine" : "我的"}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                              <div className="flex shrink-0 flex-col items-end gap-1.5" />
                            </div>

                            <p className="mt-4 line-clamp-3 flex-1 text-sm leading-6 text-muted-foreground">
                              {locale === "en"
                                ? meta?.id === "phylo-create-skill"
                                  ? s.description.replace("Phylo BioAgent skills", "BioAgent skills")
                                  : s.description
                                : meta
                                  ? skillDescZh(meta.id, s.description)
                                  : s.description}
                            </p>

                            {s.tags.length > 0 ? (
                              <div className="mt-3 flex flex-wrap gap-1.5">
                                {s.tags.slice(0, 4).map((tag) => (
                                  <span
                                    key={tag}
                                    className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground"
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            ) : null}

                            <time className="mt-3 text-xs text-muted-foreground">
                              {meta
                                ? locale === "en"
                                  ? meta.updated.replace(/(\d{4})年(\d{1,2})月(\d{1,2})日/, "$1-$2-$3")
                                  : updatedZh(meta.updated)
                                : new Date(s.updatedAt).toLocaleDateString(locale === "en" ? "en-CA" : "zh-CN")}
                            </time>

                            <div className="mt-auto flex items-center justify-between gap-3 pt-5">
                              <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                                <span className="flex h-[22px] w-[22px] items-center justify-center rounded-md bg-muted text-[9px] font-semibold">
                                  {s.scope === "official" ? "B" : "M"}
                                </span>
                                <span className="truncate">
                                  {s.scope === "official"
                                    ? locale === "en" ? "BioAgent" : "智生云算"
                                    : locale === "en" ? "Mine" : "我的"}
                                </span>
                              </span>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  aria-label={locale === "en" ? `Duplicate ${title}` : `复制技能 ${title}`}
                                  onClick={() => void copySkill(s)}
                                  disabled={busyId === s.id}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted disabled:opacity-50"
                                >
                                  {busyId === s.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                  {locale === "en" ? "Copy" : "复制"}
                                </button>
                                <button
                                  type="button"
                                  aria-label={
                                    enabled
                                      ? locale === "en" ? "Disable skill" : "停用技能"
                                      : locale === "en" ? "Enable skill" : "启用技能"
                                  }
                                  aria-pressed={enabled}
                                  onClick={() => setSkillEnabled(s.id, !enabled)}
                                  className={cn(
                                    "group/ctl inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
                                    enabled
                                      ? "border-primary/40 bg-primary/20"
                                      : "border-border bg-background text-muted-foreground hover:bg-muted",
                                  )}
                                >
                                  {enabled ? (
                                    <>
                                      <Check className="h-3.5 w-3.5 text-primary group-hover/ctl:hidden" />
                                      <span className="group-hover/ctl:hidden">{locale === "en" ? "Enabled" : "已启用"}</span>
                                      <span className="hidden text-muted-foreground group-hover/ctl:inline">
                                        {locale === "en" ? "Disable" : "停用"}
                                      </span>
                                    </>
                                  ) : (
                                    locale === "en" ? "Enable" : "启用"
                                  )}
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
