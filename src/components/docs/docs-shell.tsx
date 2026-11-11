import Link from "next/link";
import { BrandMark } from "@/components/brand/brand-mark";
import { PRODUCT_NAME_ZH } from "@/lib/brand";
import { DOC_SECTIONS, type DocLang } from "@/lib/docs/manifest";
import { docsHref } from "@/lib/runtime/docs-href";
import { cn } from "@/lib/utils";

const COPY: Record<DocLang, { search: string; support: string; open: string; toc: string; docs: string; api: string }> = {
  zh: { search: "搜索...", support: "支持", open: "打开 BioAgent", toc: "本页内容", docs: "文档", api: "API" },
  en: { search: "Search...", support: "Support", open: "Open BioAgent", toc: "On this page", docs: "Documentation", api: "API" },
};

export type TocItem = { id: string; text: string };

export function DocsShell({
  lang,
  docsBase,
  activeSlug,
  toc = [],
  children,
}: {
  lang: DocLang;
  /** Base path of the docs entry point, from runtime capabilities. */
  docsBase?: string;
  activeSlug?: string;
  toc?: TocItem[];
  children: React.ReactNode;
}) {
  const copy = COPY[lang];
  const base = docsBase || "/docs";

  return (
    <div className="min-h-screen bg-[#F9FAFB] text-[#0F1115]" data-ui-lang={lang}>
      <header className="border-b border-[#E1E5EE] bg-[#F9FAFB]">
        <div className="mx-auto flex h-16 w-full max-w-[1440px] items-center gap-6 px-6">
          <Link href={docsHref(base)} aria-label={lang === "zh" ? "BioAgent 文档" : "BioAgent Documentation"} className="inline-flex shrink-0 items-center">
            <BrandMark size={30} />
            <span className="ml-2 text-[18px] font-semibold tracking-tight">BioAgent</span>
          </Link>
          <div className="mx-auto hidden w-full max-w-[440px] md:block">
            <div className="flex h-10 items-center gap-2 rounded-xl border border-[#E1E5EE] bg-[#FFFFFF] px-3 text-sm text-[#61666B]">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <span className="flex-1">{copy.search}</span>
              <kbd className="rounded border border-[#E1E5EE] px-1.5 py-0.5 text-[11px]">Ctrl K</kbd>
            </div>
          </div>
          <nav className="ml-auto flex items-center gap-5 text-sm text-[#61666B]">
            <a href="https://bioagent.cloud" target="_blank" rel="noreferrer" className="hidden hover:text-[#0F1115] sm:inline">
              {copy.support}
            </a>
            <Link href="/new" className="inline-flex h-10 items-center gap-1.5 rounded-md bg-[#4176E6] px-4 text-sm font-medium text-white hover:bg-[#2F4C8F]">
              {copy.open}
              <span aria-hidden="true">›</span>
            </Link>
            <span className="hidden h-4 w-px bg-[#E1E5EE] sm:block" aria-hidden />
            <svg viewBox="0 0 24 24" className="hidden h-4 w-4 sm:block" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <rect x="3" y="4" width="18" height="13" rx="2" />
              <path d="M8 21h8M12 17v4" />
            </svg>
          </nav>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-[1440px] grid-cols-1 gap-10 px-6 py-10 lg:grid-cols-[260px_minmax(0,720px)_220px]">
        <aside className="hidden lg:block">
          <nav aria-label={lang === "zh" ? "文档目录" : "Documentation"} className="sticky top-10 max-h-[calc(100vh-80px)] overflow-y-auto pb-12">
            <div className="mb-7 space-y-2">
              <Link href={docsHref(base)} className="flex items-center gap-3 rounded-lg bg-[#F1F3F5] px-3 py-2 text-sm font-semibold text-[#151517]">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z" />
                  <path d="M4 5.5V21.5" />
                </svg>
                {copy.docs}
              </Link>
              <Link href={docsHref(base, "api/quickstart")} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-[#61666B] hover:bg-[#F1F3F5]">
                <span className="flex h-5 w-5 items-center justify-center rounded border border-[#E1E5EE] font-mono text-[10px]">{"</>"}</span>
                {copy.api}
              </Link>
            </div>

            {DOC_SECTIONS.map((section) => (
              <div key={section.id} className="mb-7">
                <p className="mb-2 px-3 text-[13px] font-semibold text-[#0F1115]">{section.title[lang]}</p>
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
                              ? "bg-[#F1F3F5] font-medium text-[#151517]"
                              : "text-[#4868B2] hover:bg-[#F1F3F5] hover:text-[#2C2C2E]",
                          )}
                        >
                          {item.title[lang]}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        </aside>

        <main className="min-w-0">
          <details className="mb-5 rounded-lg border border-[#E1E5EE] bg-[#FFFFFF] px-3 py-2 lg:hidden">
            <summary className="cursor-pointer text-sm font-medium">{copy.docs}</summary>
            <div className="mt-2 max-h-72 overflow-y-auto">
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
          <div className="sticky top-10 text-sm">
            <p className="mb-3 flex items-center gap-2 font-medium text-[#0F1115]">
              <span aria-hidden="true">≡</span>
              {copy.toc}
            </p>
            <ul className="space-y-2 text-[#61666B]">
              {toc.map((item) => (
                <li key={item.id}>
                  <a href={`#${item.id}`} className="block leading-5 hover:text-[#0F1115]">
                    {item.text}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}