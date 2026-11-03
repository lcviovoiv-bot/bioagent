import Link from "next/link";
import { BrandMark } from "@/components/brand/brand-mark";
import { HelpMenu } from "@/components/layout/help-menu";
import { SettingsButton } from "@/components/settings/settings-sheet";
import { DOC_SECTIONS, type DocLang } from "@/lib/docs/manifest";
import { PRODUCT_NAME_ZH } from "@/lib/brand";
import { cn } from "@/lib/utils";

const COPY: Record<DocLang, { title: string; back: string; sections: string; toc: string }> = {
  zh: { title: "文档", back: "← 工作台", sections: "目录", toc: "本页内容" },
  en: { title: "Docs", back: "← Workbench", sections: "Contents", toc: "On this page" },
};

export function DocsShell({
  lang,
  activeSlug,
  children,
}: {
  lang: DocLang;
  activeSlug?: string;
  children: React.ReactNode;
}) {
  const copy = COPY[lang];

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="glass sticky top-0 z-30 border-b border-border">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <Link href="/" aria-label={PRODUCT_NAME_ZH} className="inline-flex shrink-0">
              <BrandMark size={26} />
            </Link>
            <span className="text-sm font-semibold text-foreground">{copy.title}</span>
            <span className="hidden h-4 w-px bg-border sm:block" aria-hidden />
            <Link
              href="/workbench"
              className="hidden text-sm text-muted-foreground transition-colors hover:text-emerald-700 sm:inline dark:hover:text-emerald-300"
            >
              {copy.back}
            </Link>
          </div>
          <div className="flex items-center gap-4 text-sm text-muted-foreground">
            <HelpMenu />
            <SettingsButton />
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-7xl flex-1 gap-8 px-4 py-6">
        <aside className="hidden w-56 shrink-0 lg:block">
          <nav aria-label={copy.sections} className="sticky top-[76px] max-h-[calc(100vh-96px)] overflow-y-auto pb-8 pr-2">
            {DOC_SECTIONS.map((section) => (
              <div key={section.id} className="mb-5">
                <p className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {section.title[lang]}
                </p>
                <ul className="space-y-0.5">
                  {section.items.map((item) => {
                    const active = item.slug === activeSlug;
                    return (
                      <li key={item.slug}>
                        <Link
                          href={`/docs/${item.slug}`}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "block truncate rounded-md px-2 py-1.5 text-[13px] transition-colors",
                            active
                              ? "bg-emerald-50 font-medium text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground",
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

        <main className="min-w-0 flex-1 pb-16">
          {/* Mobile目录 — the sidebar collapses into a native disclosure. */}
          <details className="mb-4 rounded-lg border border-border bg-card px-3 py-2 lg:hidden">
            <summary className="cursor-pointer text-sm font-medium text-foreground">{copy.sections}</summary>
            <div className="mt-2 max-h-72 overflow-y-auto">
              {DOC_SECTIONS.map((section) => (
                <div key={section.id} className="mb-3">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {section.title[lang]}
                  </p>
                  <ul className="space-y-0.5">
                    {section.items.map((item) => (
                      <li key={item.slug}>
                        <Link
                          href={`/docs/${item.slug}`}
                          className={cn(
                            "block rounded px-1.5 py-1 text-[13px]",
                            item.slug === activeSlug
                              ? "bg-emerald-50 font-medium text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300"
                              : "text-muted-foreground",
                          )}
                        >
                          {item.title[lang]}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </details>

          <article className="max-w-3xl">{children}</article>
        </main>
      </div>
    </div>
  );
}
