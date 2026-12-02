import Link from "next/link";
import type { Metadata } from "next";
import { PublicSite } from "@/components/layout/public-site";
import { readLocale } from "@/lib/i18n/server";
import {
  USE_CASES,
  USE_CASE_DOMAINS,
  USE_CASE_SOURCE,
  domainLabel,
  useCaseSummary,
  useCaseTitle,
  type UseCaseDomain,
} from "@/lib/use-cases";

/**
 * Published use-case gallery. Filtering is a plain query string (`?domain=`),
 * so a filtered view is shareable and works without client JavaScript. Locale
 * follows the same settings cookie as the rest of the public site.
 */
const COPY = {
  zh: {
    eyebrow: "用例库",
    title: "真实科研用例",
    lead: "20 个已完成的科研会话，覆盖从差异表达、单细胞到蛋白设计的常见分析。这里只公开规模、方法与结论要点；会话记录和交付文件不随仓库分发。",
    all: "全部",
    filterLabel: "按领域筛选",
    cases: "用例",
    messages: "条消息",
    toolCalls: "次工具调用",
    files: "个交付文件",
    artifacts: "交付文件",
    empty: "该领域暂无用例。",
    back: "« 返回科研",
  },
  en: {
    eyebrow: "Use cases",
    title: "Real research use cases",
    lead: "Twenty completed research sessions spanning differential expression, single-cell work and protein design. Only scale, method and headline findings are published here; transcripts and delivered files are not distributed with the repository.",
    all: "All",
    filterLabel: "Filter by domain",
    cases: "use cases",
    messages: "messages",
    toolCalls: "tool calls",
    files: "delivered files",
    artifacts: "Artifacts",
    empty: "No use case in this domain yet.",
    back: "« back to research",
  },
} as const;

type SearchParams = Promise<{ domain?: string }>;

function isDomain(value: string | undefined): value is UseCaseDomain {
  return Boolean(value) && USE_CASE_DOMAINS.some((item) => item.id === value);
}

export async function generateMetadata(): Promise<Metadata> {
  const lang = await readLocale();
  const copy = COPY[lang];
  return {
    title: `${copy.title} | BioAgent`,
    description: copy.lead,
  };
}

export default async function UseCaseIndexPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const lang = await readLocale();
  const copy = COPY[lang];
  const { domain } = await searchParams;
  const active = isDomain(domain) ? domain : undefined;
  const items = active ? USE_CASES.filter((item) => item.domain === active) : USE_CASES;

  return (
    <PublicSite current="research" wide>
      <nav className="text-sm">
        <Link href="/research" className="text-muted-foreground hover:text-foreground">
          {copy.back}
        </Link>
      </nav>

      <p className="mt-8 text-xs font-medium uppercase tracking-wider text-primary">{copy.eyebrow}</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">{copy.title}</h1>
      <p className="mt-4 max-w-2xl leading-relaxed text-muted-foreground">{copy.lead}</p>

      <dl className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <ScaleStat value={USE_CASE_SOURCE.cases} label={copy.cases} />
        <ScaleStat value={USE_CASE_SOURCE.messages} label={copy.messages} />
        <ScaleStat value={USE_CASE_SOURCE.toolCalls} label={copy.toolCalls} />
        <ScaleStat value={USE_CASE_SOURCE.files} label={copy.files} />
      </dl>

      <section className="mt-10" aria-labelledby="domain-filter">
        <h2 id="domain-filter" className="text-sm font-medium text-muted-foreground">
          {copy.filterLabel}
        </h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <FilterChip href="/research/cases" label={copy.all} active={!active} />
          {USE_CASE_DOMAINS.map((item) => (
            <FilterChip
              key={item.id}
              href={`/research/cases?domain=${item.id}`}
              label={lang === "zh" ? item.zh : item.en}
              active={active === item.id}
            />
          ))}
        </div>
      </section>

      {items.length === 0 ? (
        <p className="mt-12 text-muted-foreground">{copy.empty}</p>
      ) : (
        <div className="mt-8 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <Link
              key={item.slug}
              href={`/research/cases/${item.slug}`}
              className="group flex flex-col rounded-xl border border-border bg-card p-6 transition-colors hover:border-primary/40"
              data-testid="use-case-card"
            >
              <p className="text-xs font-medium uppercase tracking-wider text-primary">
                {domainLabel(item.domain, lang)}
              </p>
              <h2 className="mt-2 text-lg font-semibold leading-snug group-hover:underline">
                {useCaseTitle(item, lang)}
              </h2>
              <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                {useCaseSummary(item, lang)}
              </p>

              <div className="mt-4 flex flex-wrap gap-1.5">
                {item.tools.map((tool) => (
                  <span
                    key={tool}
                    className="rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                  >
                    {tool}
                  </span>
                ))}
              </div>

              <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-4 text-xs text-muted-foreground">
                <span>
                  <strong className="font-semibold text-foreground">{item.artifacts.count}</strong>{" "}
                  {copy.artifacts}
                </span>
                <span>
                  <strong className="font-semibold text-foreground">{item.messages}</strong>{" "}
                  {copy.messages}
                </span>
                <span>
                  <strong className="font-semibold text-foreground">{item.toolCalls}</strong>{" "}
                  {copy.toolCalls}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </PublicSite>
  );
}

function ScaleStat({ value, label }: { value: number; label: string }) {
  return (
    <div className="rounded-xl border border-border bg-card px-5 py-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value.toLocaleString("en-US")}</dd>
    </div>
  );
}

function FilterChip({ href, label, active }: { href: string; label: string; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={
        active
          ? "rounded-full border border-primary bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
          : "rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground hover:border-primary/40 hover:text-foreground"
      }
    >
      {label}
    </Link>
  );
}
