"use client";

import { useState } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
} from "lucide-react";
import { mdComponents } from "@/components/workbench/biomni/BiomniWorkbench";
import { cn } from "@/lib/utils";
import type { BioAgentSkillMeta } from "@/lib/biomni/skills-index";
import { categoryZh, skillDescZh, skillDisplayName, updatedZh } from "@/lib/biomni/skills-i18n";
import { useSkillEnabled } from "@/lib/biomni/use-skill-preferences";
import {
  SKILL_PACKAGES,
  flattenPackage,
  packageFileCount,
  type SkillPackageNode,
} from "@/lib/biomni/skill-packages";

/* 复刻 /skills/<id>：技能详情（头部 + Overview/Files页签 + Primary markdown 卡片） */

/** 包内Files树 —— 目录可折叠，Files可点选预览。 */
function PackageTree({
  nodes,
  depth = 0,
  selected,
  onSelect,
  closed,
  onToggle,
}: {
  nodes: SkillPackageNode[];
  depth?: number;
  selected: string;
  onSelect: (path: string) => void;
  closed: Set<string>;
  onToggle: (path: string) => void;
}) {
  return (
    <>
      {nodes.map((n) => {
        const isOpen = !closed.has(n.path);
        if (n.kind === "dir") {
          return (
            <div key={n.path}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => onToggle(n.path)}
                style={{ paddingLeft: 10 + depth * 14 }}
                className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/60"
              >
                {isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                )}
                {isOpen ? (
                  <FolderOpen className="h-4 w-4 shrink-0" />
                ) : (
                  <Folder className="h-4 w-4 shrink-0" />
                )}
                <span className="truncate font-medium">{n.name}</span>
              </button>
              {isOpen && n.children && (
                <PackageTree
                  nodes={n.children}
                  depth={depth + 1}
                  selected={selected}
                  onSelect={onSelect}
                  closed={closed}
                  onToggle={onToggle}
                />
              )}
            </div>
          );
        }
        const active = selected === n.path;
        return (
          <button
            key={n.path}
            type="button"
            onClick={() => onSelect(n.path)}
            style={{ paddingLeft: 10 + depth * 14 }}
            className={cn(
              "flex w-full items-start gap-2 rounded-xl px-2 py-2 text-left transition-colors",
              active ? "bg-muted" : "hover:bg-muted/60",
            )}
          >
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-mono text-xs">{n.name}</p>
              <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                {n.ext && <span>{n.ext}</span>}
                {n.size && <span>{n.size}</span>}
              </div>
            </div>
          </button>
        );
      })}
    </>
  );
}

export function SkillDetailView({
  skill,
  markdown,
  brandingNotice,
}: {
  skill: BioAgentSkillMeta;
  markdown: string;
  brandingNotice?: string;
}) {
  const [tab, setTab] = useState<"overview" | "files">("overview");
  const [enabled, setEnabled] = useSkillEnabled(skill.id, skill.enabled);
  const [menuOpen, setMenuOpen] = useState(false);

  const pkg = SKILL_PACKAGES[skill.id];
  const allFiles = pkg ? flattenPackage(pkg).filter((n) => n.kind === "file") : [];
  const [pickedPath, setPickedPath] = useState(
    () => allFiles.find((f) => f.name === "SKILL.md")?.path ?? allFiles[0]?.path ?? "",
  );
  const [closedDirs, setClosedDirs] = useState<Set<string>>(new Set());
  const picked = allFiles.find((f) => f.path === pickedPath) ?? null;

  const toggleDir = (path: string) =>
    setClosedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <div className="h-full min-h-0 flex-1 overflow-hidden">
        <section className="flex h-full min-h-0 min-w-0 flex-1 overflow-hidden">
          <div className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto">
            {/* 头部 */}
            <div className="border-b border-black/10 bg-card px-6 py-10">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="mb-6">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href="/workbench/skills"
                        className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md px-2 py-1 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <ArrowLeft className="h-4 w-4" />
                        返回中心
                      </Link>
                    </div>
                  </div>

                  {skill.beta ? (
                    <div className="mb-3">
                      <span title="This skill has not yet been fully reviewed or tested. Its behavior and outputs may change." className="inline-flex items-center rounded-md bg-[#f6f7df] px-3 py-1 text-xs font-semibold text-[#6c742c]">Beta</span>
                    </div>
                  ) : null}

                  <h2 className="font-serif text-5xl leading-tight tracking-tight">{skillDisplayName(skill.id, skill.name)}</h2>
                  {brandingNotice && <p className="mt-3 text-sm text-muted-foreground">{brandingNotice}</p>}

                  <div className="mt-6 max-w-6xl">
                    <p className="mb-4 break-words text-xl leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                      {skill.description}
                    </p>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-2">
                    <span
                      className="rounded-md border border-black/10 bg-background px-2.5 py-1 text-xs text-muted-foreground"
                    >
                      {skill.category ? skill.category.replaceAll("_", " ") : "General"}
                    </span>
                    {skill.updated && (
                      <span className="rounded-md border border-black/10 bg-background px-2.5 py-1 text-xs text-muted-foreground">
                        {skill.updated.replace("Last updated", "Last Updated")}
                      </span>
                    )}
                  </div>

                  <p className="mt-4 text-xs text-muted-foreground">
                    复制该技能可创建你自己的可编辑副本。
                  </p>
                </div>

                <div className="flex items-center gap-3 self-start">
                  <button
                    type="button"
                    aria-label={enabled ? "停用技能" : "启用技能"}
                    onClick={() => setEnabled(!enabled)}
                    aria-pressed={enabled}
                    className={cn(
                      "group/ctl inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-colors",
                      enabled
                        ? "border-primary/40 bg-primary/20 text-foreground"
                        : "border-border bg-background text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {enabled ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-primary group-hover/ctl:hidden" />
                        <span className="group-hover/ctl:hidden">Enabled</span>
                        <span className="hidden text-muted-foreground group-hover/ctl:inline">
                          停用
                        </span>
                      </>
                    ) : (
                      "启用"
                    )}
                  </button>
                  <div className="relative">
                    <button
                      type="button"
                      aria-label="技能操作"
                      aria-expanded={menuOpen}
                      onClick={() => setMenuOpen((open) => !open)}
                      className="inline-flex h-9 w-9 items-center justify-center text-foreground transition-colors hover:text-muted-foreground"
                    >
                      <Ellipsis className="h-5 w-5" />
                    </button>
                    {menuOpen ? (
                      <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-44 rounded-lg border border-border bg-popover p-1 shadow-xl">
                        <button type="button" role="menuitem" onClick={() => { void navigator.clipboard?.writeText(window.location.href); setMenuOpen(false); }} className="flex w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent">Copy skill</button>
                        <button type="button" role="menuitem" onClick={() => { setEnabled((value) => !value); setMenuOpen(false); }} className="flex w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent">{enabled ? "Disable skill" : "Enable skill"}</button>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>

            {/* 页签 */}
            <div className="flex-none border-b border-black/10 px-6 py-4">
              <div
                role="tablist"
                className="grid h-10 w-full max-w-xs grid-cols-2 items-center justify-center rounded-xl bg-muted/50 p-1 text-muted-foreground"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "overview"}
                  onClick={() => setTab("overview")}
                  className={cn(
                    "inline-flex items-center justify-center whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
                    tab === "overview"
                      ? "bg-background text-foreground shadow-sm"
                      : "hover:text-foreground",
                  )}
                >
                  <Eye className="mr-1.5 h-4 w-4" />
                  Overview
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "files"}
                  onClick={() => setTab("files")}
                  className={cn(
                    "inline-flex items-center justify-center whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
                    tab === "files"
                      ? "bg-background text-foreground shadow-sm"
                      : "hover:text-foreground",
                  )}
                >
                  <FolderTree className="mr-1.5 h-4 w-4" />
                  Files
                </button>
              </div>
            </div>

            {/* 内容 */}
            <div className="px-6 py-6">
              {tab === "overview" ? (
                <div className="rounded-[28px] border border-black/10 bg-card shadow-[0_16px_40px_rgba(39,34,26,0.06)]">
                  <div className="border-b border-black/10 px-5 py-4">
                    <div>
                      <p className="text-sm font-medium">Primary markdown</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Main guidance loaded from the skill package.
                      </p>
                    </div>
                  </div>
                  <div className="px-5 py-5">
                    {markdown ? (
                      <div className="max-w-full break-words [overflow-wrap:anywhere]">
                        <ReactMarkdown components={mdComponents}>{markdown}</ReactMarkdown>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        No markdown preview is available for this skill yet.
                      </p>
                    )}
                  </div>
                </div>
              ) : pkg ? (
                <div className="overflow-hidden rounded-[28px] border border-black/10 bg-card">
                  <div className="grid min-h-0 lg:grid-cols-[320px_minmax(0,1fr)]">
                    {/* 包内Files树 */}
                    <div className="border-b border-black/10 px-4 py-4 lg:border-b-0 lg:border-r">
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <p className="text-xs font-medium text-muted-foreground">Skill package files</p>
                        <span className="text-[11px] text-muted-foreground">
                          {packageFileCount(pkg)} 个Files
                        </span>
                      </div>
                      <div className="space-y-1">
                        <PackageTree
                          nodes={pkg}
                          selected={pickedPath}
                          onSelect={setPickedPath}
                          closed={closedDirs}
                          onToggle={toggleDir}
                        />
                      </div>
                    </div>

                    {/* 预览 */}
                    <div className="min-w-0 px-4 py-4">
                      <div className="mb-3">
                        <p className="truncate font-mono text-sm">{picked?.name ?? "—"}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Preview the text content of a file in the package.
                        </p>
                      </div>
                      <div className="max-h-[62vh] overflow-auto rounded-2xl border border-black/10 bg-background px-6 py-5">
                        {picked?.name === "SKILL.md" && markdown ? (
                          <div className="max-w-full break-words [overflow-wrap:anywhere]">
                            <ReactMarkdown components={mdComponents}>{markdown}</ReactMarkdown>
                          </div>
                        ) : (
                          <div className="py-10 text-center text-xs text-muted-foreground">
                            <p className="text-sm text-foreground">
                              {picked ? picked.path : "No file selected"}
                            </p>
                            <p className="mt-2">
                              {picked
                                ? "The body of this file is not included in the captured audit; only the file list and size are preserved."
                                : "Select a file on the left to preview it."}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-[28px] border border-black/10 bg-card p-5">
                  <div className="flex items-center gap-2 text-sm">
                    <FileText className="h-4 w-4 text-muted-foreground" />
                    <span className="font-mono">SKILL.md</span>
                    <span className="text-xs text-muted-foreground">— Primary markdown</span>
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground">
                    该技能的包内Files清单未在采集中导出，接入后在此展示完整目录树。
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
