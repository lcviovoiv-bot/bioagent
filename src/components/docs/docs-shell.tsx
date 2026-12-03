import Link from "next/link";
import { BookOpen, Code2, Globe, Mail, MessageCircle, Sparkles } from "lucide-react";
import { BrandMark } from "@/components/brand/brand-mark";
import { DocsLocaleToggle } from "@/components/docs/docs-locale-toggle";
import { DocsSearchModal } from "@/components/docs/docs-search-modal";
import { DocsSidebar } from "@/components/docs/docs-sidebar";
import {
  DocsThemeHeaderButton,
  DocsThemeProvider,
  DocsThemeSegmentedControl,
} from "@/components/docs/docs-theme-provider";
import { DocsToc, type TocItem } from "@/components/docs/docs-toc";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { getDocsSearchIndex } from "@/lib/docs/content";
import { tabForSlug, type DocLang, type DocsTab } from "@/lib/docs/manifest";
import { docsHref } from "@/lib/runtime/docs-href";
import { cn } from "@/lib/utils";

export type { TocItem, DocsTab };

const COPY: Record<
  DocLang,
  {
    support: string;
    open: string;
    helpCenter: string;
    whatsNew: string;
    api: string;
    mobileNav: string;
    footerTagline: string;
    footerCredit: string;
    footerCols: {
      product: string;
      help: string;
      bioagent: string;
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
      trustCenter: string;
      privacy: string;
    };
  }
> = {
  zh: {
    support: "联系支持",
    open: "打开 BioAgent",
    helpCenter: "帮助中心",
    whatsNew: "更新日志",
    api: "API",
    mobileNav: "文档导航",
    footerTagline: `由 ${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN} 打造的生物医学 AI 研究工作台。`,
    footerCredit: "BioAgent 帮助中心",
    footerCols: {
      product: "PRODUCT",
      help: "HELP",
      bioagent: "BIOAGENT",
      trust: "TRUST",
    },
    links: {
      openApp: "打开 BioAgent",
      pricing: "方案与定价",
      deployment: "部署选项",
      apiRef: "API 参考",
      quickstart: "快速开始",
      faq: "常见问题",
      bug: "报告问题",
      contact: "联系支持",
      about: "关于 BioAgent",
      blog: "博客",
      careers: "加入我们",
      trustCenter: "信任与安全",
      privacy: "隐私政策",
    },
  },
  en: {
    support: "Contact support",
    open: "Open BioAgent",
    helpCenter: "Help center",
    whatsNew: "What's new",
    api: "API",
    mobileNav: "Documentation",
    footerTagline: `The AI research workspace for biomedical science, built by ${PRODUCT_NAME_EN}.`,
    footerCredit: "BioAgent Help Center",
    footerCols: {
      product: "PRODUCT",
      help: "HELP",
      bioagent: "BIOAGENT",
      trust: "TRUST",
    },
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
      trustCenter: "Trust center",
      privacy: "Privacy",
    },
  },
};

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
  const resolvedTab: DocsTab = activeTab ?? tabForSlug(activeSlug);
  const searchIndex = getDocsSearchIndex(lang);

  return (
    <DocsThemeProvider lang={lang}>
      {/* Sticky two-row header: 64px utility + 48px tab bar = 112px */}
      <header className="sticky top-0 z-30 border-b border-[var(--docs-border)] bg-[var(--docs-bg)]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-[1440px] items-center gap-4 px-5 sm:px-6">
          <Link
            href={docsHref(base, "introduction")}
            aria-label={lang === "zh" ? "BioAgent 帮助中心" : "BioAgent Help Center"}
            className="inline-flex shrink-0 items-center gap-2.5 text-[var(--docs-ink)] transition-opacity hover:opacity-85"
          >
            <BrandMark size={28} />
            <span className="hidden text-[16px] font-semibold tracking-tight sm:inline">
              BioAgent
            </span>
          </Link>

          {/* Centered interactive Search trigger + Ctrl+K modal */}
          <div className="mx-auto flex flex-1 justify-center px-2">
            <DocsSearchModal index={searchIndex} lang={lang} docsBase={base} />
          </div>

          <nav
            aria-label={lang === "zh" ? "顶部操作" : "Utility links"}
            className="flex shrink-0 items-center gap-2.5 sm:gap-3.5"
          >
            <Link
              href={docsHref(base, "support/customer-support")}
              className="hidden text-sm text-[var(--docs-ink-muted)] transition-colors hover:text-[var(--docs-ink)] md:inline"
            >
              {copy.support}
            </Link>
            <Link
              href="/new"
              className="inline-flex h-9 items-center gap-1 rounded-full bg-[var(--docs-accent)] px-3.5 text-sm font-medium text-white transition-colors hover:bg-[var(--docs-accent-hover)]"
            >
              <span>{copy.open}</span>
              <span aria-hidden="true">›</span>
            </Link>
            <DocsLocaleToggle lang={lang} />
            <DocsThemeHeaderButton lang={lang} />
          </nav>
        </div>

        {/* Second row: 48px 3-tab horizontal bar */}
        <div className="mx-auto flex h-12 w-full max-w-[1440px] items-end gap-6 px-5 sm:px-6">
          <Link
            href={docsHref(base, "introduction")}
            className={cn(
              "inline-flex h-full items-center gap-1.5 border-b-2 text-[13.5px] font-medium transition-colors",
              resolvedTab === "help"
                ? "border-[var(--docs-accent)] text-[var(--docs-ink)]"
                : "border-transparent text-[var(--docs-ink-subtle)] hover:text-[var(--docs-ink)]",
            )}
          >
            <BookOpen className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
            <span>{copy.helpCenter}</span>
          </Link>
          <Link
            href={docsHref(base, "whats-new")}
            className={cn(
              "inline-flex h-full items-center gap-1.5 border-b-2 text-[13.5px] font-medium transition-colors",
              resolvedTab === "whats-new"
                ? "border-[var(--docs-accent)] text-[var(--docs-ink)]"
                : "border-transparent text-[var(--docs-ink-subtle)] hover:text-[var(--docs-ink)]",
            )}
          >
            <Sparkles className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
            <span>{copy.whatsNew}</span>
          </Link>
          <Link
            href={docsHref(base, "api/quickstart")}
            className={cn(
              "inline-flex h-full items-center gap-1.5 border-b-2 text-[13.5px] font-medium transition-colors",
              resolvedTab === "api"
                ? "border-[var(--docs-accent)] text-[var(--docs-ink)]"
                : "border-transparent text-[var(--docs-ink-subtle)] hover:text-[var(--docs-ink)]",
            )}
          >
            <Code2 className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
            <span>{copy.api}</span>
          </Link>
        </div>
      </header>

      {/* Main 3-column layout: 288px sidebar | 674px content | 264px TOC */}
      <div className="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 lg:grid-cols-[288px_minmax(0,1fr)_264px]">
        <aside className="hidden border-r border-[var(--docs-border)] px-4 py-7 lg:block">
          <nav
            aria-label={lang === "zh" ? "文档目录" : "Documentation"}
            className="sticky top-[132px] max-h-[calc(100vh-152px)] overflow-y-auto pb-10 pr-1"
          >
            <DocsSidebar
              lang={lang}
              docsBase={base}
              activeTab={resolvedTab}
              activeSlug={activeSlug}
            />
          </nav>
        </aside>

        <main className="min-w-0 px-5 py-8 sm:px-10 lg:py-10">
          {/* Mobile collapsible navigation */}
          <details className="mb-6 rounded-xl border border-[var(--docs-border)] bg-[var(--docs-card)] px-4 py-2.5 lg:hidden">
            <summary className="cursor-pointer text-sm font-medium text-[var(--docs-ink)]">
              {copy.mobileNav}
            </summary>
            <div className="mt-3 max-h-80 overflow-y-auto border-t border-[var(--docs-border)] pt-3">
              <DocsSidebar
                lang={lang}
                docsBase={base}
                activeTab={resolvedTab}
                activeSlug={activeSlug}
              />
            </div>
          </details>

          <article className="mx-auto w-full max-w-[674px] min-w-0">{children}</article>
        </main>

        <aside className="hidden px-4 py-10 lg:block">
          <DocsToc items={toc} lang={lang} />
        </aside>
      </div>

      {/* Full-width 4-column editorial footer */}
      <footer className="mt-16 border-t border-[var(--docs-border)] bg-[var(--docs-card)]">
        <div className="mx-auto w-full max-w-[1440px] px-6 py-14">
          <div className="grid gap-10 md:grid-cols-[1.5fr_1fr_1fr_1fr_1fr]">
            <div className="flex flex-col justify-between gap-6">
              <div>
                <Link
                  href={docsHref(base, "introduction")}
                  className="inline-flex items-center gap-2 text-[var(--docs-ink)]"
                >
                  <BrandMark size={26} />
                </Link>
                <p className="docs-serif mt-4 max-w-[260px] text-[17px] leading-[1.45] text-[var(--docs-ink)]">
                  {copy.footerTagline}
                </p>
              </div>
              <div className="flex items-center gap-3.5 text-[var(--docs-ink-subtle)]">
                <Link
                  href="/"
                  aria-label="BioAgent website"
                  className="transition-colors hover:text-[var(--docs-accent)]"
                >
                  <Globe className="h-4 w-4" strokeWidth={1.8} />
                </Link>
                <Link
                  href={docsHref(base, "support/customer-support")}
                  aria-label="Community support"
                  className="transition-colors hover:text-[var(--docs-accent)]"
                >
                  <MessageCircle className="h-4 w-4" strokeWidth={1.8} />
                </Link>
                <a
                  href="mailto:support@bioagent.cloud"
                  aria-label="Email support"
                  className="transition-colors hover:text-[var(--docs-accent)]"
                >
                  <Mail className="h-4 w-4" strokeWidth={1.8} />
                </a>
              </div>
            </div>

            <div>
              <p className="docs-mono-label">{copy.footerCols.product}</p>
              <ul className="mt-4 space-y-2.5 text-[13px] text-[var(--docs-ink-muted)]">
                <li>
                  <Link href="/new" className="hover:text-[var(--docs-ink)]">
                    {copy.links.openApp}
                  </Link>
                </li>
                <li>
                  <Link href="/pricing" className="hover:text-[var(--docs-ink)]">
                    {copy.links.pricing}
                  </Link>
                </li>
                <li>
                  <Link
                    href={docsHref(base, "deployment-options")}
                    className="hover:text-[var(--docs-ink)]"
                  >
                    {copy.links.deployment}
                  </Link>
                </li>
                <li>
                  <Link
                    href={docsHref(base, "api/quickstart")}
                    className="hover:text-[var(--docs-ink)]"
                  >
                    {copy.links.apiRef}
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <p className="docs-mono-label">{copy.footerCols.help}</p>
              <ul className="mt-4 space-y-2.5 text-[13px] text-[var(--docs-ink-muted)]">
                <li>
                  <Link
                    href={docsHref(base, "quickstart")}
                    className="hover:text-[var(--docs-ink)]"
                  >
                    {copy.links.quickstart}
                  </Link>
                </li>
                <li>
                  <Link href={docsHref(base, "faq")} className="hover:text-[var(--docs-ink)]">
                    {copy.links.faq}
                  </Link>
                </li>
                <li>
                  <Link
                    href={docsHref(base, "support/bug-reporting")}
                    className="hover:text-[var(--docs-ink)]"
                  >
                    {copy.links.bug}
                  </Link>
                </li>
                <li>
                  <Link
                    href={docsHref(base, "support/customer-support")}
                    className="hover:text-[var(--docs-ink)]"
                  >
                    {copy.links.contact}
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <p className="docs-mono-label">{copy.footerCols.bioagent}</p>
              <ul className="mt-4 space-y-2.5 text-[13px] text-[var(--docs-ink-muted)]">
                <li>
                  <Link
                    href={docsHref(base, "introduction")}
                    className="hover:text-[var(--docs-ink)]"
                  >
                    {copy.links.about}
                  </Link>
                </li>
                <li>
                  <Link href="/blog" className="hover:text-[var(--docs-ink)]">
                    {copy.links.blog}
                  </Link>
                </li>
                <li>
                  <Link href="/careers" className="hover:text-[var(--docs-ink)]">
                    {copy.links.careers}
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <p className="docs-mono-label">{copy.footerCols.trust}</p>
              <ul className="mt-4 space-y-2.5 text-[13px] text-[var(--docs-ink-muted)]">
                <li>
                  <Link href="/enterprise" className="hover:text-[var(--docs-ink)]">
                    {copy.links.trustCenter}
                  </Link>
                </li>
                <li>
                  <Link href="/privacy" className="hover:text-[var(--docs-ink)]">
                    {copy.links.privacy}
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--docs-border)] pt-6 text-xs text-[var(--docs-ink-subtle)]">
            <div className="flex items-center gap-4">
              <span>© {new Date().getFullYear()} {copy.footerCredit}</span>
              <Link
                href={docsHref(base, "llms.txt")}
                className="font-mono text-[11px] hover:text-[var(--docs-ink)]"
              >
                llms.txt
              </Link>
            </div>
            <DocsThemeSegmentedControl lang={lang} />
          </div>
        </div>
      </footer>
    </DocsThemeProvider>
  );
}
