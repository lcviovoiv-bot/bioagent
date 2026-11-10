"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { BIOAGENT_SKILLS, SKILL_CATEGORIES } from "@/lib/biomni/skills-index";
import { categoryZh, skillDescZh, skillDisplayName, updatedZh } from "@/lib/biomni/skills-i18n";
import { isSkillEnabled } from "@/lib/biomni/skill-preferences";
import { setSkillEnabled, useDisabledSkillIds } from "@/lib/biomni/use-skill-preferences";
import { skillCopyToMeta } from "@/lib/biomni/skill-copies";
import { useSkillCopies } from "@/lib/biomni/use-skill-copies";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

/* 复刻 /skills（Skill Hub）：抬头 + 搜索 + Source 筛选行 + 卡片网格 */

const SOURCE_LABELS = [
  { id: "all", zh: "全部", en: "All" },
  { id: "mine", zh: "我的", en: "Mine" },
  { id: "lab", zh: "智生云算", en: "BioAgent Lab" },
  { id: "team", zh: "团队", en: "Team" },
  { id: "community", zh: "社区", en: "Community" },
];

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

export function SkillsView() {
  const { locale } = useI18n();
  const menuRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const [q, setQ] = useState("");
  const [source, setSource] = useState("all");
  const [category, setCategory] = useState("");
  const [catOpen, setCatOpen] = useState(false);
  const disabledSkillIds = useDisabledSkillIds();
  const copies = useSkillCopies();
  const copyMetas = useMemo(() => copies.map(skillCopyToMeta), [copies]);
  const sources = SOURCE_LABELS.map((item) => ({
    ...item,
    count:
      item.id === "all"
        ? BIOAGENT_SKILLS.length + copies.length
        : item.id === "mine"
          ? copies.length
          : item.id === "lab"
            ? BIOAGENT_SKILLS.length
            : 0,
  }));

  const filterSkills = (items: typeof BIOAGENT_SKILLS) => {
    const k = q.trim().toLowerCase();
    return items
      .filter((s) => {
        if (category && s.category !== category) return false;
        if (!k) return true;
        return (
          skillDisplayName(s.id, s.name).toLowerCase().includes(k) ||
          s.id.toLowerCase().includes(k) ||
          s.description.toLowerCase().includes(k) ||
          skillDescZh(s.id, s.description).toLowerCase().includes(k) ||
          s.category.toLowerCase().includes(k) ||
          categoryZh(s.category).includes(k)
        );
      })
      .sort((a, b) => {
        const rank = (id: string) => {
          const i = FEATURED_ORDER.indexOf(id);
          return i === -1 ? FEATURED_ORDER.length : i;
        };
        return rank(a.id) - rank(b.id);
      });
  };

  const mineList = useMemo(() => filterSkills(copyMetas), [category, copyMetas, q]);
  const labList = useMemo(() => {
    if (source === "mine" || source === "team" || source === "community") return [];
    return filterSkills(BIOAGENT_SKILLS);
  }, [category, q, source]);
  const visibleMine = source === "all" || source === "mine" ? mineList : [];
  const visibleLab = source === "all" || source === "lab" ? labList : [];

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
                      <div className="rounded px-3 py-2 text-sm text-muted-foreground">
                        <div>{locale === "en" ? "Upload skill" : "上传技能"}</div>
                        <div className="mt-0.5 text-xs">{locale === "en" ? "Not available yet" : "暂不可用"}</div>
                      </div>
                      <div className="rounded px-3 py-2 text-sm text-muted-foreground">
                        <div>{locale === "en" ? "Create with BioAgent Lab" : "使用 BioAgent Lab 创建"}</div>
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
                    placeholder={locale === "en" ? "Search all your skills..." : "搜索技能名称、描述或分类…"}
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
                    {sources.map((s) => {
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
                          {s[locale]}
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

                {/* 网格 */}
                {visibleMine.length === 0 && visibleLab.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
                    {locale === "en" ? "No matching skills." : "没有匹配的技能。"}
                  </div>
                ) : (
                  <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,460px),1fr))]">
                    <div className="contents">
                      {visibleMine.length > 0 ? (
                        <>
                      <div className="col-span-full mb-[30px] mt-5 flex items-center gap-3 first:mt-0.5">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                          <span className="text-[11px] font-semibold">M</span>
                        </span>
                        <span className="text-lg">{locale === "en" ? "Mine" : "我的"}</span>
                        <span className="text-[11px] text-muted-foreground">
                          {locale === "en" ? `${visibleMine.length} on` : `${visibleMine.length} 个`}
                        </span>
                        <span className="h-px flex-1 bg-border" />
                      </div>
                      {visibleMine.map((s) => {
                        const enabled = isSkillEnabled(s.id, s.enabled, disabledSkillIds);
                        return (
                        <article
                          key={s.id}
                          className="group flex min-h-[220px] cursor-pointer flex-col rounded-[24px] border border-border bg-background p-5 text-left transition-all hover:border-primary/30"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <Link href={`/workbench/skills/${s.id}`}>
                                <h3 className="truncate text-lg leading-7 hover:underline">
                                  {s.name}
                                </h3>
                              </Link>
                              <div className="mt-1 flex items-center gap-2">
                                <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                                  {locale === "en" ? s.category : categoryZh(s.category)}
                                </p>
                              </div>
                            </div>
                          </div>
                          <p className="mt-4 line-clamp-3 flex-1 text-sm leading-6 text-muted-foreground">
                            {s.description}
                          </p>
                          <time className="mt-3 text-xs text-muted-foreground">
                            {locale === "en" ? s.updated.replace(/(\d{4})年(\d{1,2})月(\d{1,2})日/, "$1-$2-$3") : updatedZh(s.updated)}
                          </time>
                          <div className="mt-auto flex items-center justify-between gap-3 pt-5">
                            <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                              <span className="flex h-[22px] w-[22px] items-center justify-center rounded-md bg-muted text-[9px] font-semibold">
                                M
                              </span>
                              <span className="truncate">{locale === "en" ? "You" : "我的"}</span>
                            </span>
                          </div>
                        </article>
                        );
                      })}
                        </>
                      ) : null}
                      {visibleLab.length > 0 ? (
                        <>
                      <div className="col-span-full mb-[30px] mt-5 flex items-center gap-3 first:mt-0.5">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                          <span className="text-[11px] font-semibold">B</span>
                        </span>
                        <span className="text-lg">{locale === "en" ? "From BioAgent Lab" : "来自智生云算"}</span>
                        <span className="text-[11px] text-muted-foreground">
                          {locale === "en" ? `${visibleLab.length} on` : `${visibleLab.length} 个`}
                        </span>
                        <span className="h-px flex-1 bg-border" />
                      </div>

                      {visibleLab.map((s) => {
                        const enabled = isSkillEnabled(s.id, s.enabled, disabledSkillIds);
                        return (
                        <article
                          key={s.id}
                          className="group flex min-h-[220px] cursor-pointer flex-col rounded-[24px] border border-border bg-background p-5 text-left transition-all hover:border-primary/30"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <Link href={`/workbench/skills/${s.id}`}>
                                <h3 className="truncate text-lg leading-7 hover:underline">
                                  {skillDisplayName(s.id, s.name)}
                                </h3>
                              </Link>
                              <div className="mt-1 flex items-center gap-2">
                                <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                                  {locale === "en" ? s.category : categoryZh(s.category)}
                                </p>
                                {s.beta ? <span title="This skill has not yet been fully reviewed or tested. Its behavior and outputs may change." className="rounded-full border border-[#D3E2FF] bg-[#EDF3FE] px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-[#4868B2]">{locale === "en" ? "Beta" : "测试版"}</span> : null}
                              </div>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-1.5" />
                          </div>

                          <p className="mt-4 line-clamp-3 flex-1 text-sm leading-6 text-muted-foreground">
                            {locale === "en" ? (s.id === "phylo-create-skill" ? s.description.replace("Phylo BioAgent skills", "BioAgent skills") : s.description) : skillDescZh(s.id, s.description)}
                          </p>

                          <time className="mt-3 text-xs text-muted-foreground">
                            {locale === "en" ? s.updated.replace(/(\d{4})年(\d{1,2})月(\d{1,2})日/, "$1-$2-$3") : updatedZh(s.updated)}
                          </time>

                          <div className="mt-auto flex items-center justify-between gap-3 pt-5">
                            <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                              <span className="flex h-[22px] w-[22px] items-center justify-center rounded-md bg-muted text-[9px] font-semibold">
                                B
                              </span>
                              <span className="truncate">{locale === "en" ? "BioAgent" : "智生云算"}</span>
                            </span>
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
                        </article>
                        );
                      })}
                        </>
                      ) : null}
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
