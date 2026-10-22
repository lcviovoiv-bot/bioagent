"use client";

import { useState } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import {
  ArrowLeft,
  Check,
  Ellipsis,
  Eye,
  FileText,
  FolderTree,
} from "lucide-react";
import { mdComponents } from "@/components/workbench/biomni/BiomniWorkbench";
import { cn } from "@/lib/utils";
import type { BioAgentSkillMeta } from "@/lib/biomni/skills-index";
import { categoryZh, skillDescZh, updatedZh } from "@/lib/biomni/skills-i18n";

/* 复刻 /skills/<id>：技能详情（头部 + Overview/Files 页签 + 主文档 Markdown 卡片） */

export function SkillDetailView({
  skill,
  markdown,
}: {
  skill: BioAgentSkillMeta;
  markdown: string;
}) {
  const [tab, setTab] = useState<"overview" | "files">("overview");
  const [enabled, setEnabled] = useState(skill.enabled);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <div className="h-full min-h-0 flex-1 overflow-hidden">
        <section className="flex h-full min-h-0 min-w-0 flex-1 overflow-hidden">
          <div className="flex h-full min-h-0 flex-col overflow-y-auto">
            {/* 头部 */}
            <div className="border-b border-black/10 bg-card px-6 py-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="mb-3">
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

                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {skill.category ? categoryZh(skill.category) : "通用"}
                    </span>
                  </div>

                  <h2 className="mt-3 text-3xl leading-tight">{skill.name}</h2>

                  <div className="mt-4 max-w-4xl">
                    <p className="mb-3 break-words leading-relaxed text-foreground [overflow-wrap:anywhere]">
                      {skillDescZh(skill.id, skill.description)}
                    </p>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span
                      className="rounded-md border border-black/10 bg-background px-2.5 py-1 text-xs text-muted-foreground"
                    >
                      {skill.category ? categoryZh(skill.category) : "通用"}
                    </span>
                    {skill.updated && (
                      <span className="rounded-md border border-black/10 bg-background px-2.5 py-1 text-xs text-muted-foreground">
                        {updatedZh(skill.updated)}
                      </span>
                    )}
                  </div>

                  <p className="mt-3 text-xs text-muted-foreground">
                    复制该技能可创建你自己的可编辑副本。
                  </p>
                </div>

                <div className="flex items-center gap-3 self-start">
                  <button
                    type="button"
                    aria-label={enabled ? "停用技能" : "启用技能"}
                    onClick={() => setEnabled((v) => !v)}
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
                        <span className="group-hover/ctl:hidden">已启用</span>
                        <span className="hidden text-muted-foreground group-hover/ctl:inline">
                          停用
                        </span>
                      </>
                    ) : (
                      "启用"
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label="技能操作"
                    className="inline-flex h-9 w-9 items-center justify-center text-foreground transition-colors hover:text-muted-foreground"
                  >
                    <Ellipsis className="h-5 w-5" />
                  </button>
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
                  概览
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
                  文件
                </button>
              </div>
            </div>

            {/* 内容 */}
            <div className="px-6 py-6">
              {tab === "overview" ? (
                <div className="rounded-[28px] border border-black/10 bg-card shadow-[0_16px_40px_rgba(39,34,26,0.06)]">
                  <div className="border-b border-black/10 px-5 py-4">
                    <div>
                      <p className="text-sm font-medium">主文档 Markdown</p>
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
                        该技能的正文尚未采集（本次只抓到列表卡片信息）。把它的详情页抓一份给我即可补齐。
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-[28px] border border-black/10 bg-card p-5">
                  <div className="flex items-center gap-2 text-sm">
                    <FileText className="h-4 w-4 text-muted-foreground" />
                    <span className="font-mono">SKILL.md</span>
                    <span className="text-xs text-muted-foreground">— 主文档 Markdown</span>
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground">
                    该技能的包内文件清单未在采集中导出，接入后在此展示完整目录树。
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
