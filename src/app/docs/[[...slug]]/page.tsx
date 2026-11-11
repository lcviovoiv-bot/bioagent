import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DocMarkdown } from "@/components/docs/doc-markdown";
import { CopyPageButton } from "@/components/docs/copy-page-button";
import { DocsShell } from "@/components/docs/docs-shell";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { getDocPage } from "@/lib/docs/content";
import { DOC_ORDER, DOC_SECTIONS, docNeighbours, findDoc } from "@/lib/docs/manifest";
import { readLocale } from "@/lib/i18n/server";
import { readCapabilities } from "@/lib/runtime/capabilities";

type PageProps = { params: Promise<{ slug?: string[] }> };

const COPY = {
  zh: {
    indexTitle: "文档中心",
    indexLead: `按功能、API 与支持分类整理的${PRODUCT_NAME_ZH}使用说明。左侧选择条目，或从下面的分组进入。`,
    pages: "篇文档",
    prev: "上一篇",
    next: "下一篇",
    start: "从产品介绍开始",
  },
  en: {
    indexTitle: "Docs",
    indexLead: "Guides for features, API and support. Pick a section below, or use the sidebar.",
    pages: "pages",
    prev: "Previous",
    next: "Next",
    start: "Start with the introduction",
  },
} as const;

function resolveSlug(slug?: string[]): string | null {
  if (!slug || slug.length === 0) return null;
  return slug.join("/");
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const lang = await readLocale();
  const key = resolveSlug(slug);
  const item = key ? findDoc(key) : undefined;
  const docsLabel = lang === "en" ? "Docs" : "文档";
  const brandName = lang === "en" ? PRODUCT_NAME_EN : PRODUCT_NAME_ZH;
  if (!item) return { title: { absolute: `${docsLabel} · ${brandName}` } };
  return {
    title: { absolute: `${item.title[lang]} · ${docsLabel} · ${brandName}` },
    description: item.summary?.[lang],
  };
}

function tocFor(markdown: string): { id: string; text: string }[] {
  return [...markdown.matchAll(/^##\s+(.+)$/gm)]
    .map((match) => {
      const text = match[1].replace(/[*_`]/g, "").trim();
      const id = text.toLowerCase().replace(/[^\p{Letter}\p{Number}\s-]/gu, "").trim().replace(/\s+/g, "-");
      return { id, text };
    })
    .filter((item) => item.text && item.id);
}

export default async function DocsPage({ params }: PageProps) {
  const { slug } = await params;
  const lang = await readLocale();
  const copy = COPY[lang];
  const key = resolveSlug(slug);

  if (!key) {
    return (
      <DocsShell lang={lang} docsBase={readCapabilities().docsUrl}>
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{copy.indexTitle}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">{copy.indexLead}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {DOC_ORDER.length} {copy.pages}
          </p>
        </div>

        <div className="space-y-8">
          {DOC_SECTIONS.map((section) => (
            <section key={section.id}>
              <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {section.title[lang]}
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {section.items.map((item) => (
                  <Link
                    key={item.slug}
                    href={`/docs/${item.slug}`}
                    className="group rounded-lg border border-border bg-card px-3.5 py-3 transition-colors hover:border-emerald-300 hover:bg-emerald-50/50 dark:hover:border-emerald-500/40 dark:hover:bg-emerald-500/5"
                  >
                    <span className="block text-sm font-medium text-foreground group-hover:text-emerald-800 dark:group-hover:text-emerald-300">
                      {item.title[lang]}
                    </span>
                    {item.summary?.[lang] ? (
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                        {item.summary[lang]}
                      </span>
                    ) : null}
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      </DocsShell>
    );
  }

  const page = getDocPage(key, lang);
  if (!page) notFound();

  const { prev, next } = docNeighbours(key);
  const section = DOC_SECTIONS.find((entry) => entry.items.some((item) => item.slug === key));

  return (
    <DocsShell lang={lang} docsBase={readCapabilities().docsUrl} activeSlug={key} toc={tocFor(page.markdown)}>
      {section ? (
        <p className="mb-2 text-[13px] font-medium text-[#4868B2]">
          {section.title[lang]}
        </p>
      ) : null}

      {page.fallback ? (
        <p
          data-testid="docs-translation-notice"
          className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800"
        >
          {lang === "zh"
            ? "本页暂无中文译文，以下为英文原文。"
            : "No Chinese translation is available for this page; showing the English original."}
        </p>
      ) : null}

      <CopyPageButton markdown={page.markdown} lang={lang} />
      <DocMarkdown markdown={page.markdown} />

      <nav className="mt-12 flex flex-col gap-2 border-t border-border pt-5 sm:flex-row sm:justify-between">
        {prev ? (
          <Link
            href={`/docs/${prev.slug}`}
            className="group rounded-lg border border-border px-3 py-2 transition-colors hover:border-emerald-300 hover:bg-emerald-50/50 dark:hover:border-emerald-500/40 dark:hover:bg-emerald-500/5"
          >
            <span className="block text-[11px] text-muted-foreground">{copy.prev}</span>
            <span className="text-sm font-medium text-foreground group-hover:text-emerald-800 dark:group-hover:text-emerald-300">
              {prev.title[lang]}
            </span>
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link
            href={`/docs/${next.slug}`}
            className="group rounded-lg border border-border px-3 py-2 text-right transition-colors hover:border-emerald-300 hover:bg-emerald-50/50 sm:ml-auto dark:hover:border-emerald-500/40 dark:hover:bg-emerald-500/5"
          >
            <span className="block text-[11px] text-muted-foreground">{copy.next}</span>
            <span className="text-sm font-medium text-foreground group-hover:text-emerald-800 dark:group-hover:text-emerald-300">
              {next.title[lang]}
            </span>
          </Link>
        ) : null}
      </nav>
    </DocsShell>
  );
}
