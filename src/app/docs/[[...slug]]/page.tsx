import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { CopyPageButton } from "@/components/docs/copy-page-button";
import { DocMarkdown } from "@/components/docs/doc-markdown";
import { DocsShell } from "@/components/docs/docs-shell";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import {
  extractHeadings,
  getDocPage,
  splitDocHeader,
} from "@/lib/docs/content";
import {
  DOC_SLUG_ALIASES,
  canonicalDocSlug,
  docNeighbours,
  findDoc,
  type DocHttpMethod,
} from "@/lib/docs/manifest";
import { readLocale } from "@/lib/i18n/server";
import { readCapabilities } from "@/lib/runtime/capabilities";
import { cn } from "@/lib/utils";

type PageProps = { params: Promise<{ slug?: string[] }> };

/** Anchors preserved on the Help Center welcome landing view (`/docs`). */
export const WELCOME_SECTION_ANCHORS = [
  "choose-a-path",
  "what-you-can-do",
  "browse-by-topic",
  "deployment-options",
  "related-guides",
] as const;

const METHOD_BADGE: Record<DocHttpMethod, string> = {
  GET: "bg-[#EDF3FE] text-[#2E4780] border-[#C7D7FF]",
  POST: "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]",
  PUT: "bg-[#F8FBFF] text-[#466CC1] border-[#B5C7FE]",
  PATCH: "bg-[#F8FBFF] text-[#466CC1] border-[#B5C7FE]",
  DELETE: "bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]",
};

function resolveSlug(slug?: string[]): string {
  if (!slug || slug.length === 0) return "introduction";
  return slug.join("/");
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const lang = await readLocale();
  const key = canonicalDocSlug(resolveSlug(slug));
  const item = findDoc(key);
  const docsLabel = lang === "en" ? "Help Center" : "帮助中心";
  const brandName = lang === "en" ? PRODUCT_NAME_EN : PRODUCT_NAME_ZH;
  if (!item) return { title: { absolute: `${docsLabel} · ${brandName}` } };
  return {
    title: { absolute: `${item.title[lang]} · ${docsLabel} · ${brandName}` },
    description: item.summary?.[lang],
  };
}

export default async function DocsPage({ params }: PageProps) {
  const { slug } = await params;
  const rawKey = resolveSlug(slug);

  // Redirect legacy aliases cleanly (e.g. /docs/features/deployment-options -> /docs/deployment-options)
  if (rawKey in DOC_SLUG_ALIASES) {
    permanentRedirect(`/docs/${DOC_SLUG_ALIASES[rawKey]}`);
  }

  const lang = await readLocale();
  const key = canonicalDocSlug(rawKey);
  const page = getDocPage(key, lang);
  if (!page) notFound();

  const { item, markdown, fallback } = page;
  const { title: mdTitle, subtitle: mdSubtitle, body } = splitDocHeader(markdown);
  const displayTitle = mdTitle || item.title[lang];
  const displaySubtitle = mdSubtitle || item.summary?.[lang];
  const toc = extractHeadings(body);
  const { prev, next } = docNeighbours(key);
  const breadcrumb = item.breadcrumb[lang];

  return (
    <DocsShell
      lang={lang}
      docsBase={readCapabilities().docsUrl}
      activeSlug={key}
      activeTab={item.tab}
      toc={toc}
    >
      {/* Mono uppercase breadcrumb + serif H1 + right-aligned Copy page button */}
      <header className="mb-8">
        {breadcrumb.length > 0 ? (
          <p className="docs-mono-label mb-2.5 flex flex-wrap items-center gap-1.5">
            {breadcrumb.map((part, idx) => (
              <span key={`${part}-${idx}`} className="inline-flex items-center gap-1.5">
                {idx > 0 ? <span aria-hidden="true">/</span> : null}
                <span>{part}</span>
              </span>
            ))}
          </p>
        ) : null}

        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="docs-serif min-w-0 flex-1 text-[2.4rem] leading-[1.1] tracking-[-0.01em] text-[var(--docs-ink)] sm:text-[2.6rem]">
            {displayTitle}
          </h1>
          <CopyPageButton markdown={markdown} lang={lang} />
        </div>

        {displaySubtitle ? (
          <p className="mt-3 text-[16.5px] leading-[1.55] text-[var(--docs-ink-muted)]">
            {displaySubtitle}
          </p>
        ) : null}

        {item.method && item.endpoint ? (
          <div className="mt-4 inline-flex max-w-full items-center gap-2.5 rounded-lg border border-[var(--docs-border)] bg-[var(--docs-card)] px-3 py-1.5 font-mono text-xs">
            <span
              className={cn(
                "rounded border px-1.5 py-0.5 text-[10.5px] font-semibold leading-none",
                METHOD_BADGE[item.method],
              )}
            >
              {item.method}
            </span>
            <span className="truncate text-[var(--docs-ink)]">{item.endpoint}</span>
          </div>
        ) : null}
      </header>

      {fallback ? (
        <p
          data-testid="docs-translation-notice"
          className="mb-6 rounded-xl border border-[var(--docs-accent-border)] bg-[var(--docs-accent-soft)] px-4 py-2.5 text-[13.5px] text-[var(--docs-accent-ink)]"
        >
          {lang === "zh"
            ? "本页暂无中文译文，以下为英文原文。"
            : "No Chinese translation is available for this page; showing the English original."}
        </p>
      ) : null}

      <DocMarkdown markdown={body} />

      {/* Minimalist Prev / Next pagination matching the live Help Center */}
      {prev || next ? (
        <nav
          aria-label={lang === "zh" ? "文档分页导航" : "Page navigation"}
          className="mt-14 flex items-center justify-between gap-4 border-t border-[var(--docs-border)] pt-6 text-sm"
        >
          {prev ? (
            <Link
              href={`/docs/${prev.slug}`}
              className="group inline-flex items-center gap-1.5 font-medium text-[var(--docs-ink-muted)] transition-colors hover:text-[var(--docs-accent)]"
            >
              <ChevronLeft
                className="h-4 w-4 text-[var(--docs-ink-subtle)] transition-transform group-hover:-translate-x-0.5 group-hover:text-[var(--docs-accent)]"
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <span>{prev.navLabel?.[lang] ?? prev.title[lang]}</span>
            </Link>
          ) : (
            <span />
          )}

          {next ? (
            <Link
              href={`/docs/${next.slug}`}
              className="group ml-auto inline-flex items-center gap-1.5 text-right font-medium text-[var(--docs-ink-muted)] transition-colors hover:text-[var(--docs-accent)]"
            >
              <span>{next.navLabel?.[lang] ?? next.title[lang]}</span>
              <ChevronRight
                className="h-4 w-4 text-[var(--docs-ink-subtle)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--docs-accent)]"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </Link>
          ) : null}
        </nav>
      ) : null}
    </DocsShell>
  );
}
