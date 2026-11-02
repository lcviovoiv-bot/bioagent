"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight, FileText, FlaskConical, MessageSquarePlus } from "lucide-react";
import { useI18n } from "@/lib/i18n";

const ITEMS = [
  {
    icon: MessageSquarePlus,
    href: "/workbench/new",
    zh: { title: "从新任务开始", description: "在工作台输入问题，开始一个新的 BioAgent 对话。", link: "新建任务" },
    en: { title: "Start a new task", description: "Enter a question in the workbench to start a new BioAgent conversation.", link: "New task" },
  },
  {
    icon: FileText,
    href: "/workbench/files",
    zh: { title: "浏览工作文件", description: "在云盘中浏览、搜索和预览工作文件。", link: "打开云盘" },
    en: { title: "Browse your files", description: "Browse, search and preview work files in your drive.", link: "Open files" },
  },
  {
    icon: FlaskConical,
    href: "/workbench/skills",
    zh: { title: "探索技能目录", description: "按名称、描述或分类查找技能，并查看技能详情。", link: "浏览技能" },
    en: { title: "Explore the skills catalog", description: "Find skills by name, description or category and view their details.", link: "Browse skills" },
  },
];

export function WhatsNewView() {
  const { locale } = useI18n();
  const [page, setPage] = useState(0);
  const item = ITEMS[page];
  const copy = item[locale];
  const Icon = item.icon;
  const en = locale === "en";

  return (
    <div className="h-full min-h-0 overflow-y-auto bg-background text-foreground">
      <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-5 py-8 sm:px-8 sm:py-12">
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">BioAgent</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">{en ? "What's New" : "功能介绍"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{en ? "Discover features available in BioAgent." : "了解 BioAgent 中可用的功能。"}</p>

        <article className="mt-8 overflow-hidden rounded-2xl border border-border bg-card text-card-foreground">
          <div className="flex min-h-48 items-center justify-center bg-muted/50 sm:min-h-64" aria-hidden="true">
            <div className="flex h-24 w-24 items-center justify-center rounded-3xl border border-border bg-background shadow-sm">
              <Icon className="h-10 w-10 text-primary" strokeWidth={1.5} />
            </div>
          </div>
          <div className="p-6 sm:p-8">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{en ? "Feature guide" : "功能指南"}</p>
            <h2 className="mt-2 text-2xl font-semibold">{copy.title}</h2>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">{copy.description}</p>
            <Link href={item.href} className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">
              {copy.link}<ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </article>

        <nav aria-label={en ? "Feature pages" : "功能介绍分页"} className="mt-6 flex items-center justify-center gap-4">
          <button type="button" onClick={() => setPage(page - 1)} disabled={page === 0} aria-label={en ? "Previous page" : "上一页"} className="rounded-md border border-border p-2 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span aria-live="polite" className="text-sm tabular-nums text-muted-foreground">{page + 1} / {ITEMS.length}</span>
          <button type="button" onClick={() => setPage(page + 1)} disabled={page === ITEMS.length - 1} aria-label={en ? "Next page" : "下一页"} className="rounded-md border border-border p-2 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40">
            <ChevronRight className="h-4 w-4" />
          </button>
        </nav>
      </main>
    </div>
  );
}
