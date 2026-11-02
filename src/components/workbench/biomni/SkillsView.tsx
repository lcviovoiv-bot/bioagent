"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { BIOAGENT_SKILLS, SKILL_CATEGORIES } from "@/lib/biomni/skills-index";
import { categoryZh, skillDescZh, skillDisplayName, updatedZh } from "@/lib/biomni/skills-i18n";
import { cn } from "@/lib/utils";

/* 复刻 /skills（Skill Hub）：抬头 + 搜索 + Source 筛选行 + 卡片网格 */

const SOURCES = [
  { id: "all", label: "全部", count: BIOAGENT_SKILLS.length },
  { id: "mine", label: "我的", count: 0 },
  { id: "lab", label: "智生云算", count: BIOAGENT_SKILLS.length },
  { id: "team", label: "团队", count: 0 },
  { id: "community", label: "社区", count: 0 },
];

export function SkillsView() {
  const [q, setQ] = useState("");
  const [source, setSource] = useState("all");
  const [category, setCategory] = useState("");
  const [catOpen, setCatOpen] = useState(false);

  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return BIOAGENT_SKILLS.filter((s) => {
      if (source === "mine" || source === "team" || source === "community") return false;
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
    });
  }, [category, q, source]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background">
          <div className="relative h-full w-full overflow-hidden">
            <div className="h-full w-full overflow-y-auto">
              <div className="mx-auto w-full max-w-[1480px] px-5 py-6 sm:px-8 lg:px-10 lg:py-8">
                {/* 抬头 */}
                <div className="mb-6 flex items-center gap-4">
                  <div className="flex min-w-0 flex-col">
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      技能中心
                    </span>
                    <h1 className="truncate text-2xl font-normal leading-tight">技能</h1>
                  </div>
                  <div className="flex-1" />
                  <button
                    type="button"
                    className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md border border-border bg-background px-3 py-2 text-sm font-medium transition-colors hover:bg-muted"
                  >
                    <Plus className="h-4 w-4" />
                    新建技能
                  </button>
                </div>

                {/* 搜索 */}
                <div className="relative mb-5">
                  <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="搜索技能名称、描述或分类…"
                    aria-label="搜索技能"
                    className="w-full rounded-full border border-border bg-background py-2.5 pl-12 pr-4 text-sm outline-none transition-colors placeholder:text-muted-foreground"
                  />
                </div>

                {/* Source 行 */}
                <div className="mb-8 flex flex-wrap items-center gap-3">
                  <span className="text-xs uppercase tracking-[0.14em] text-muted-foreground">
                    来源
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
                              : "border-black/10 text-muted-foreground hover:bg-muted",
                          )}
                        >
                          {s.label}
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
                        <span>{category ? categoryZh(category) : "全部分类"}</span>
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
                            全部分类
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
                              <span className="truncate">{categoryZh(c)}</span>
                              {category === c && <Check className="h-3.5 w-3.5 shrink-0" />}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 网格 */}
                {list.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
                    没有匹配的技能。
                  </div>
                ) : (
                  <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr))]">
                    <div className="contents">
                      <div className="col-span-full mt-5 flex items-center gap-3 first:mt-0.5">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                          <span className="text-[11px] font-semibold">B</span>
                        </span>
                        <span className="text-lg">来自智生云算</span>
                        <span className="text-[11px] text-muted-foreground">
                          {list.length} 个
                        </span>
                        <span className="h-px flex-1 bg-black/[0.14]" />
                      </div>

                      {list.map((s) => (
                        <article
                          key={s.id}
                          className="group flex min-h-[220px] cursor-pointer flex-col rounded-[24px] border border-border bg-background p-5 text-left transition-all hover:border-black/20"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <Link href={`/workbench/skills/${s.id}`}>
                                <h3 className="truncate text-lg leading-7 hover:underline">
                                  {skillDisplayName(s.id, s.name)}
                                </h3>
                              </Link>
                              <p className="mt-1 text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                                {categoryZh(s.category)}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-1.5" />
                          </div>

                          <p className="mt-4 line-clamp-3 flex-1 text-sm leading-6 text-muted-foreground">
                            {skillDescZh(s.id, s.description)}
                          </p>

                          <time className="mt-3 text-xs text-muted-foreground">
                            {updatedZh(s.updated)}
                          </time>

                          <div className="mt-auto flex items-center justify-between gap-3 pt-5">
                            <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                              <span className="flex h-[22px] w-[22px] items-center justify-center rounded-md bg-muted text-[9px] font-semibold">
                                B
                              </span>
                              <span className="truncate">智生云算</span>
                            </span>
                            <button
                              type="button"
                              className={cn(
                                "group/ctl inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
                                s.enabled
                                  ? "border-primary/40 bg-primary/20"
                                  : "border-border bg-background text-muted-foreground hover:bg-muted",
                              )}
                            >
                              {s.enabled ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-primary group-hover/ctl:hidden" />
                                  <span className="group-hover/ctl:hidden">已启用</span>
                                  <span className="hidden text-muted-foreground group-hover/ctl:inline">
                                    停用
                                  </span>
                                </>
                              ) : (
                                "启用"
                              )}
                            </button>
                          </div>
                        </article>
                      ))}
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
