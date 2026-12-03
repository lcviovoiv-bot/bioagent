import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { PublicSite } from "@/components/layout/public-site";
import { readLocale } from "@/lib/i18n/server";
import {
  USE_CASES,
  domainLabel,
  findUseCase,
  useCaseSummary,
  useCaseTitle,
} from "@/lib/use-cases";

/**
 * Use-case detail. Every slug is statically generated from the catalogue; an
 * unknown slug 404s. The page reports scale and method only — transcripts and
 * delivered files stay outside the repository.
 */
const COPY = {
  zh: {
    back: "« 返回用例库",
    summary: "概要",
    method: "方法",
    highlights: "这条用例说明了什么",
    tools: "用到的工具",
    artifacts: "交付文件",
    kinds: "文件类型",
    scale: "会话规模",
    messages: "条消息",
    toolCalls: "次工具调用",
    files: "个交付文件",
    toolsCount: "种工具",
    footer:
      "会话记录与交付文件未公开，数字来自 2026-12-02 全量采集。本页只保留可核对的规模、方法与结论要点，不包含原始会话正文。",
    notFound: "未找到该用例。",
  },
  en: {
    back: "« back to use cases",
    summary: "Summary",
    method: "Method",
    highlights: "What this run demonstrates",
    tools: "Tools used",
    artifacts: "Delivered files",
    kinds: "File types",
    scale: "Session scale",
    messages: "messages",
    toolCalls: "tool calls",
    files: "delivered files",
    toolsCount: "distinct tools",
    footer:
      "Session transcripts and delivered files are not public. Figures come from the full capture on 2026-12-02. This page keeps only verifiable scale, method and headline findings; it contains no transcript body.",
    notFound: "Use case not found.",
  },
} as const;

export function generateStaticParams(): { slug: string }[] {
  return USE_CASES.map((item) => ({ slug: item.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const lang = await readLocale();
  const item = findUseCase(slug);
  if (!item) return { title: COPY[lang].notFound };
  return {
    title: `${useCaseTitle(item, lang)} | BioAgent`,
    description: useCaseSummary(item, lang),
  };
}

export default async function UseCaseDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const lang = await readLocale();
  const copy = COPY[lang];
  const item = findUseCase(slug);
  if (!item) notFound();

  return (
    <PublicSite current="research" wide>
      <nav className="text-sm">
        <Link href="/research/cases" className="text-muted-foreground hover:text-foreground">
          {copy.back}
        </Link>
      </nav>

      <article className="mt-8 max-w-3xl">
        <p className="text-xs font-medium uppercase tracking-wider text-primary">
          {domainLabel(item.domain, lang)}
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">{useCaseTitle(item, lang)}</h1>
        <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
          {useCaseSummary(item, lang)}
        </p>

        <section className="mt-10">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            {copy.method}
          </h2>
          <p className="mt-3 leading-relaxed">{item.method}</p>
        </section>

        <section className="mt-10">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            {copy.highlights}
          </h2>
          <ul className="mt-3 space-y-2">
            {item.highlights.map((point) => (
              <li key={point} className="flex gap-3 leading-relaxed">
                <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-10">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            {copy.tools}
          </h2>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {item.tools.map((tool) => (
              <span
                key={tool}
                className="rounded-md border border-border bg-card px-2.5 py-1 font-mono text-xs text-foreground"
              >
                {tool}
              </span>
            ))}
          </div>
        </section>

        <section className="mt-10">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            {copy.artifacts}
          </h2>
          <p className="mt-3 text-sm text-muted-foreground">
            {item.artifacts.count} {copy.files}
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {item.artifacts.kinds.map((kind) => (
              <span
                key={kind}
                className="rounded-md border border-border px-2.5 py-1 font-mono text-xs text-muted-foreground"
              >
                .{kind}
              </span>
            ))}
          </div>
        </section>

        <section className="mt-10 rounded-xl border border-border bg-card p-6">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            {copy.scale}
          </h2>
          <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Metric value={item.messages} label={copy.messages} />
            <Metric value={item.toolCalls} label={copy.toolCalls} />
            <Metric value={item.artifacts.count} label={copy.files} />
            <Metric value={item.tools.length} label={copy.toolsCount} />
          </dl>
        </section>

        <p className="mt-10 border-t border-border pt-5 text-xs leading-relaxed text-muted-foreground">
          {copy.footer}
        </p>
      </article>
    </PublicSite>
  );
}

function Metric({ value, label }: { value: number; label: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value.toLocaleString("en-US")}</dd>
    </div>
  );
}
