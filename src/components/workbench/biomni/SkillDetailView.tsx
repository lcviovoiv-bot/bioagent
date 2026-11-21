"use client";

import { useEffect, useMemo, useState } from "react";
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
  MessageSquare,
} from "lucide-react";
import { useRouter } from "next/navigation";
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
import { SKILL_PACKAGES_CAPTURED } from "@/lib/biomni/skill-packages-captured";
import { T, useI18n } from "@/lib/i18n";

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
            aria-label={n.ext && n.size ? `${n.name} ${n.ext} ${n.size}` : undefined}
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
  const router = useRouter();
  const { locale } = useI18n();
  const [enabled, setEnabled] = useSkillEnabled(skill.id, skill.enabled);
  const [menuOpen, setMenuOpen] = useState(false);

  // 手工整理的 3 个流水线技能优先；其余走 Files 页采集还原的清单
  const pkg = SKILL_PACKAGES[skill.id] ?? SKILL_PACKAGES_CAPTURED[skill.id];
  const allFiles = pkg ? flattenPackage(pkg).filter((n) => n.kind === "file") : [];
  const [pickedPath, setPickedPath] = useState(
    () => allFiles.find((f) => f.name === "SKILL.md")?.path ?? allFiles[0]?.path ?? "",
  );
  const [closedDirs, setClosedDirs] = useState<Set<string>>(new Set());
  const picked = allFiles.find((f) => f.path === pickedPath) ?? null;

  // 包内文件正文按需拉取：一份技能一个 JSON，命中后缓存在组件内。
  const [fileBodies, setFileBodies] = useState<Record<string, string> | null>(null);
  const [bodyState, setBodyState] = useState<"idle" | "loading" | "ready" | "missing">("idle");

  useEffect(() => {
    setFileBodies(null);
    setBodyState("idle");
  }, [skill.id]);

  useEffect(() => {
    if (!picked || picked.name === "SKILL.md" || fileBodies || bodyState !== "idle") return;
    let alive = true;
    setBodyState("loading");
    fetch(`/skill-files/${encodeURIComponent(skill.id)}.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: { files?: Record<string, { text?: string }> }) => {
        if (!alive) return;
        const map: Record<string, string> = {};
        for (const [k, v] of Object.entries(data.files ?? {})) {
          if (typeof v?.text === "string") map[k] = v.text;
        }
        setFileBodies(map);
        setBodyState("ready");
      })
      .catch(() => alive && setBodyState("missing"));
    return () => {
      alive = false;
    };
  }, [picked, fileBodies, bodyState, skill.id]);

  const pickedBody = useMemo(() => {
    if (!picked || !fileBodies) return null;
    const hit = fileBodies[picked.path];
    return typeof hit === "string" ? hit : null;
  }, [picked, fileBodies]);

  /** 超大文件只渲染头部，避免 1.8 MB JSON 卡住主线程；完整内容仍在数据文件里。 */
  const PREVIEW_LIMIT = 200_000;
  const bodyTruncated = !!pickedBody && pickedBody.length > PREVIEW_LIMIT;
  const bodyText = pickedBody
    ? bodyTruncated
      ? pickedBody.slice(0, PREVIEW_LIMIT)
      : pickedBody
    : null;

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
                        href="/skills"
                        className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md px-2 py-1 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <ArrowLeft className="h-4 w-4" />
                        <T>{"返回中心"}</T></Link>
                    </div>
                  </div>

                  {skill.beta ? (
                    <div className="mb-3">
                      <span title="This skill has not yet been fully reviewed or tested. Its behavior and outputs may change." className="inline-flex items-center rounded-md bg-[#EDF3FE] px-3 py-1 text-xs font-semibold text-[#4868B2]">{locale === "en" ? "Beta" : "测试版"}</span>
                    </div>
                  ) : null}

                  <h2 className="font-serif text-5xl leading-tight tracking-tight">{skillDisplayName(skill.id, skill.name)}</h2>
                  {brandingNotice && <p className="mt-3 text-sm text-muted-foreground">{brandingNotice}</p>}

                  <div className="mt-6 max-w-6xl">
                    <p className="mb-4 break-words text-xl leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                      {locale === "en" ? skill.description : skillDescZh(skill.id, skill.description)}
                    </p>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-2">
                    <span
                      className="rounded-md border border-black/10 bg-background px-2.5 py-1 text-xs text-muted-foreground"
                    >
                      {locale === "en"
                        ? skill.category
                          ? skill.category.replaceAll("_", " ")
                          : "General"
                        : categoryZh(skill.category || "General")}
                    </span>
                    {skill.updated && (
                      <span className="rounded-md border border-black/10 bg-background px-2.5 py-1 text-xs text-muted-foreground">
                        {locale === "en" ? skill.updated.replace("Last updated", "Last Updated") : updatedZh(skill.updated)}
                      </span>
                    )}
                  </div>

                  <p className="mt-4 text-xs text-muted-foreground">
                    <T>{"复制该技能可创建你自己的可编辑副本。"}</T></p>
                </div>

                <div className="flex items-center gap-3 self-start">
                  {/* Biomni parity: every skill page carries an "Open in chat"
                      entry that opens a task with this skill already bound.
                      Before this, the only entries were 复制/停用, which the
                      audit recorded as 0/101 pages offering a conversation
                      entry point. */}
                  <button
                    type="button"
                    aria-label={locale === "en" ? "Open in chat" : "在对话中打开"}
                    onClick={() => router.push(
                      `/new?skill=${encodeURIComponent(skill.id)}&skillName=${encodeURIComponent(skillDisplayName(skill.id, skill.name))}`,
                    )}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-black/10 bg-background px-4 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    {locale === "en" ? "Open in chat" : "在对话中打开"}
                  </button>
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
                        <span className="group-hover/ctl:hidden">{locale === "en" ? "Enabled" : "已启用"}</span>
                        <span className="hidden text-muted-foreground group-hover/ctl:inline">
                          <T>{"停用"}</T></span>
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
                        <button type="button" role="menuitem" onClick={() => { void navigator.clipboard?.writeText(window.location.href); setMenuOpen(false); }} className="flex w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent">{locale === "en" ? "Copy skill" : "复制技能"}</button>
                        <button type="button" role="menuitem" onClick={() => { setEnabled(!enabled); setMenuOpen(false); }} className="flex w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent">{enabled ? (locale === "en" ? "Disable skill" : "停用技能") : locale === "en" ? "Enable skill" : "启用技能"}</button>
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
                  {locale === "en" ? "Overview" : "概览"}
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
                  {locale === "en" ? "Files" : "文件"}
                </button>
              </div>
            </div>

            {/* 内容 */}
            <div className="px-6 py-6">
              {tab === "overview" ? (
                <div className="rounded-[28px] border border-black/10 bg-card shadow-[0_16px_40px_rgba(39,34,26,0.06)]">
                  <div className="border-b border-black/10 px-5 py-4">
                    <div>
                      <p className="text-sm font-medium">{locale === "en" ? "Primary markdown" : "主文档"}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {locale === "en" ? "Main guidance loaded from the skill package." : "从技能包加载的主说明。"}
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
                        {locale === "en" ? "No markdown preview is available for this skill yet." : "这个技能还没有可预览的 Markdown。"}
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
                          {packageFileCount(pkg)} <T>{"个Files"}</T></span>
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
                        ) : bodyText ? (
                          <>
                            {bodyTruncated && (
                              <p className="mb-3 rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                                Large file — showing first {Math.round(PREVIEW_LIMIT / 1000)}K of{" "}
                                {Math.round((pickedBody?.length ?? 0) / 1000)}K characters.
                              </p>
                            )}
                            {picked?.name.endsWith(".md") ? (
                              <div className="max-w-full break-words [overflow-wrap:anywhere]">
                                <ReactMarkdown components={mdComponents}>{bodyText}</ReactMarkdown>
                              </div>
                            ) : (
                              <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
                                <code>{bodyText}</code>
                              </pre>
                            )}
                          </>
                        ) : bodyState === "loading" ? (
                          <div className="py-10 text-center text-xs text-muted-foreground">
                            <p className="font-mono text-sm text-foreground">{picked?.path}</p>
                            <p className="mt-2">Loading file body…</p>
                          </div>
                        ) : (
                          <div className="py-10 text-center text-xs text-muted-foreground">
                            <p className="text-sm text-foreground">
                              {picked ? picked.path : "No file selected"}
                            </p>
                            <p className="mt-2">
                              {picked
                                ? bodyState === "missing"
                                  ? "This file's body was not captured. Only the file name and size are known."
                                  : "The body of this file is not included in the captured audit; only the file list and size are preserved."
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
                    <span className="text-xs text-muted-foreground">{locale === "en" ? "— Primary markdown" : "— 主文档"}</span>
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground">
                    <T>{"该技能的包内Files清单未在采集中导出，接入后在此展示完整目录树。"}</T></p>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
