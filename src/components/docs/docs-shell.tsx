import Link from "next/link";
import { BookOpen, Code2, Sparkles } from "lucide-react";
import { BrandMark } from "@/components/brand/brand-mark";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH, SUPPORT_MAILTO } from "@/lib/brand";
import { DOC_SECTIONS, type DocLang } from "@/lib/docs/manifest";
import { docsHref } from "@/lib/runtime/docs-href";
import { cn } from "@/lib/utils";

const COPY: Record<
  DocLang,
  {
    search: string;
    support: string;
    open: string;
    toc: string;
    helpCenter: string;
    whatsNew: string;
    api: string;
    footerTagline: string;
    footerCols: {
      product: string;
      help: string;
      company: string;
      trust: string;
    };
    links: {
      openApp: string;
      pricing: string;
      deployment: string;
      apiRef: string;
      quickstart: string;
      faq: string;
      bug: string;
      contact: string;
      about: string;
      blog: string;
      careers: string;
      privacy: string;
      terms: string;
      enterprise: string;
    };
  }
> = {
  zh: {
    search: "搜索文档...",
    support: "联系支持",
    open: "打开 BioAgent",
    toc: "本页内容",
    helpCenter: "帮助中心",
    whatsNew: "更新日志",
    api: "API",
    footerTagline: `面向生命科学研究的 AI 智能体工作台，由${PRODUCT_NAME_ZH}构建。`,
    footerCols: { product: "产品", help: "帮助", company: "关于", trust: "合规与信任" },
    links: {
      openApp: "打开工作台",
      pricing: "定价与方案",
      deployment: "部署选项",
      apiRef: "API 参考",
      quickstart: "快速开始",
      faq: "常见问题",
      bug: "报告问题",
      contact: "联系支持",
      about: "产品介绍",
      blog: "博客",
      careers: "招聘",
      privacy: "隐私政策",
      terms: "服务条款",
      enterprise: "企业版",
    },
  },
  en: {
    search: "Search...",
    support: "Contact support",
    open: "Open BioAgent",
    toc: "On this page",
    helpCenter: "Help center",
    whatsNew: "What's new",
    api: "API",
    footerTagline: `The AI research workspace for biomedical science, built by ${PRODUCT_NAME_EN}.`,
    footerCols: { product: "Product", help: "Help", company: "Company", trust: "Trust" },
    links: {
      openApp: "Open BioAgent",
      pricing: "Plans and pricing",
      deployment: "Deployment options",
      apiRef: "API reference",
      quickstart: "Quickstart",
      faq: "FAQ",
      bug: "Report a bug",
      contact: "Contact support",
      about: "About BioAgent",
      blog: "Blog",
      careers: "Careers",
      privacy: "Privacy",
      terms: "Terms of service",
      enterprise: "Enterprise",
    },
  },
};

export type TocItem = { id: string; text: string };
export type DocsTab = "help" | "whats-new" | "api";

export function DocsShell({
  lang,
  docsBase,
  activeSlug,
  activeTab,
  toc = [],
  children,
}: {
  lang: DocLang;
  /** Base path of the docs entry point, from runtime capabilities. */
  docsBase?: string;
  activeSlug?: string;
  activeTab?: DocsTab;
  toc?: TocItem[];
  children: React.ReactNode;
}) {
  const copy = COPY[lang];
  const base = docsBase || "/docs";
  const resolvedTab: DocsTab =
    activeTab ??
    (activeSlug === "whats-new"
      ? "whats-new"
      : activeSlug?.startsWith("api")
        ? "api"
        : "help");

  const sidebarSections =
    resolvedTab === "whats-new"
      ? []
      : resolvedTab === "api"
        ? DOC_SECTIONS.filter((s) => s.id === "api" || s.id === "api-reference")
        : DOC_SECTIONS;

  return (
    <div className="flex min-h-screen flex-col bg-[#F9FAFB] text-[#0F1115]" data-ui-lang={lang}>
      <header className="sticky top-0 z-30 border-b border-[#E1E5EE] bg-[#F9FAFB]/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center gap-6 px-6">
          <Link
            href={docsHref(base)}
            aria-label={lang === "zh" ? "BioAgent 帮助中心" : "BioAgent Help Center"}
            className="inline-flex shrink-0 items-center"
          >
            <BrandMark size={28} />
            <span className="ml-2 text-[17px] font-semibold tracking-tight">BioAgent</span>
          </Link>
          <div className="mx-auto hidden w-full max-w-[420px] md:block">
            <Link
              href={docsHref(base)}
              className="flex h-9 items-center gap-2 rounded-lg border border-[#E1E5EE] bg-[#FFFFFF] px-3 text-sm text-[#61666B] transition-colors hover:border-[#4176E6]/40"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <span className="flex-1">{copy.search}</span>
              <kbd className="rounded border border-[#E1E5EE] px-1.5 py-0.5 text-[11px]">Ctrl K</kbd>
            </Link>
          </div>
          <nav className="ml-auto flex items-center gap-5 text-sm text-[#61666B]">
            <a href={SUPPORT_MAILTO} className="hidden hover:text-[#0F1115] sm:inline">
              {copy.support}
            </a>
            <Link
              href="/new"
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#4176E6] px-4 text-sm font-medium text-white transition-colors hover:bg-[#2F4C8F]"
            >
              {copy.open}
              <span aria-hidden="true">›</span>
            </Link>
          </nav>
        </div>

        {/* 1:1 Biomni Help Center 3-tab horizontal bar */}
        <div className="mx-auto flex w-full max-w-[1440px] items-center gap-6 px-6">
          <Link
            href={docsHref(base)}
            className={cn(
              "inline-flex items-center gap-1.5 border-b-2 py-2.5 text-[13px] font-medium transition-colors",
              resolvedTab === "help"
                ? "border-[#4176E6] text-[#0F1115]"
                : "border-transparent text-[#61666B] hover:text-[#0F1115]",
            )}
          >
            <BookOpen className="h-3.5 w-3.5" />
            {copy.helpCenter}
          </Link>
          <Link
            href={docsHref(base, "whats-new")}
            className={cn(
              "inline-flex items-center gap-1.5 border-b-2 py-2.5 text-[13px] font-medium transition-colors",
              resolvedTab === "whats-new"
                ? "border-[#4176E6] text-[#0F1115]"
                : "border-transparent text-[#61666B] hover:text-[#0F1115]",
            )}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {copy.whatsNew}
          </Link>
          <Link
            href={docsHref(base, "api/quickstart")}
            className={cn(
              "inline-flex items-center gap-1.5 border-b-2 py-2.5 text-[13px] font-medium transition-colors",
              resolvedTab === "api"
                ? "border-[#4176E6] text-[#0F1115]"
                : "border-transparent text-[#61666B] hover:text-[#0F1115]",
            )}
          >
            <Code2 className="h-3.5 w-3.5" />
            {copy.api}
          </Link>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-10 px-6 py-10 lg:grid-cols-[260px_minmax(0,740px)_220px]">
        <aside className="hidden lg:block">
          <nav
            aria-label={lang === "zh" ? "文档目录" : "Documentation"}
            className="sticky top-28 max-h-[calc(100vh-128px)] overflow-y-auto pb-12"
          >
            {resolvedTab === "whats-new" ? (
              <div className="space-y-1">
                <Link
                  href={docsHref(base, "whats-new")}
                  aria-current="page"
                  className="block rounded-lg bg-[#EDF3FE] px-3 py-2 text-[14px] font-semibold text-[#2F4C8F]"
                >
                  {copy.whatsNew}
                </Link>
                <Link
                  href={docsHref(base)}
                  className="block rounded-lg px-3 py-1.5 text-[14px] text-[#61666B] hover:bg-[#F1F3F5] hover:text-[#0F1115]"
                >
                  ← {copy.helpCenter}
                </Link>
              </div>
            ) : (
              sidebarSections.map((section) => (
                <div key={section.id} className="mb-7">
                  <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-[#61666B]">
                    {section.title[lang]}
                  </p>
                  <ul className="space-y-0.5">
                    {section.items.map((item) => {
                      const active = item.slug === activeSlug;
                      return (
                        <li key={item.slug}>
                          <Link
                            href={docsHref(base, item.slug)}
                            aria-current={active ? "page" : undefined}
                            className={cn(
                              "block rounded-lg px-3 py-1.5 text-[14px] leading-5 transition-colors",
                              active
                                ? "bg-[#EDF3FE] font-semibold text-[#2F4C8F]"
                                : "text-[#4868B2] hover:bg-[#F1F3F5] hover:text-[#0F1115]",
                            )}
                          >
                            {item.title[lang]}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))
            )}
          </nav>
        </aside>

        <main className="min-w-0">
          <details className="mb-5 rounded-lg border border-[#E1E5EE] bg-[#FFFFFF] px-3 py-2 lg:hidden">
            <summary className="cursor-pointer text-sm font-medium">{copy.helpCenter}</summary>
            <div className="mt-2 max-h-72 overflow-y-auto">
              <Link href={docsHref(base, "whats-new")} className="mb-2 block py-1 text-sm font-medium text-[#4176E6]">
                {copy.whatsNew}
              </Link>
              {DOC_SECTIONS.map((section) => (
                <div key={section.id} className="mb-3">
                  <p className="mb-1 text-[11px] font-semibold text-[#61666B]">{section.title[lang]}</p>
                  <ul>
                    {section.items.map((item) => (
                      <li key={item.slug}>
                        <Link href={docsHref(base, item.slug)} className="block py-1 text-sm text-[#4868B2]">
                          {item.title[lang]}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </details>
          <article className="min-w-0">{children}</article>
        </main>

        <aside className="hidden lg:block">
          <div className="sticky top-28 text-sm">
            <p className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#61666B]">
              <span aria-hidden="true">≡</span>
              {copy.toc}
            </p>
            <ul className="space-y-2 border-l border-[#E1E5EE] pl-3 text-[13px] text-[#61666B]">
              {toc.map((item) => (
                <li key={item.id}>
                  <a href={`#${item.id}`} className="block leading-5 transition-colors hover:text-[#0F1115]">
                    {item.text}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>

      {/* 1:1 Biomni Help Center 4-column editorial footer */}
      <footer className="mt-16 border-t border-[#E1E5EE] bg-[#F1F3F5]/70">
        <div className="mx-auto grid w-full max-w-[1440px] gap-10 px-6 py-12 text-sm md:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]">
          <div>
            <Link href="/" className="inline-flex items-center gap-2">
              <BrandMark size={26} />
              <span className="text-[16px] font-semibold tracking-tight">BioAgent</span>
            </Link>
            <p className="mt-3 max-w-xs text-xs leading-relaxed text-[#61666B]">{copy.footerTagline}</p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#61666B]">
              {copy.footerCols.product}
            </p>
            <ul className="mt-3 space-y-2 text-xs text-[#4868B2]">
              <li><Link href="/new" className="hover:text-[#0F1115]">{copy.links.openApp}</Link></li>
              <li><Link href="/pricing" className="hover:text-[#0F1115]">{copy.links.pricing}</Link></li>
              <li><Link href={docsHref(base, "features/deployment-options")} className="hover:text-[#0F1115]">{copy.links.deployment}</Link></li>
              <li><Link href={docsHref(base, "api/quickstart")} className="hover:text-[#0F1115]">{copy.links.apiRef}</Link></li>
            </ul>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#61666B]">
              {copy.footerCols.help}
            </p>
            <ul className="mt-3 space-y-2 text-xs text-[#4868B2]">
              <li><Link href={docsHref(base, "quickstart")} className="hover:text-[#0F1115]">{copy.links.quickstart}</Link></li>
              <li><Link href={docsHref(base, "faq")} className="hover:text-[#0F1115]">{copy.links.faq}</Link></li>
              <li><Link href={docsHref(base, "support/bug-reporting")} className="hover:text-[#0F1115]">{copy.links.bug}</Link></li>
              <li><a href={SUPPORT_MAILTO} className="hover:text-[#0F1115]">{copy.links.contact}</a></li>
            </ul>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#61666B]">
              {copy.footerCols.company}
            </p>
            <ul className="mt-3 space-y-2 text-xs text-[#4868B2]">
              <li><Link href="/enterprise" className="hover:text-[#0F1115]">{copy.links.enterprise}</Link></li>
              <li><Link href="/blog" className="hover:text-[#0F1115]">{copy.links.blog}</Link></li>
              <li><Link href="/careers" className="hover:text-[#0F1115]">{copy.links.careers}</Link></li>
            </ul>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#61666B]">
              {copy.footerCols.trust}
            </p>
            <ul className="mt-3 space-y-2 text-xs text-[#4868B2]">
              <li><Link href="/privacy" className="hover:text-[#0F1115]">{copy.links.privacy}</Link></li>
              <li><Link href="/terms" className="hover:text-[#0F1115]">{copy.links.terms}</Link></li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}
