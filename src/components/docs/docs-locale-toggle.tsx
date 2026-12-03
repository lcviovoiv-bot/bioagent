"use client";

import { useI18n } from "@/lib/i18n";
import type { DocLang } from "@/lib/docs/manifest";

export function DocsLocaleToggle({ lang }: { lang: DocLang }) {
  const { setLocale } = useI18n();
  const next: DocLang = lang === "zh" ? "en" : "zh";
  return (
    <button
      type="button"
      onClick={() => setLocale(next)}
      data-testid="docs-locale-toggle"
      aria-label={lang === "zh" ? "Switch documentation to English" : "切换为中文文档"}
      className="inline-flex h-8 items-center rounded-lg border border-[var(--docs-border)] bg-[var(--docs-surface)] px-2.5 text-xs font-medium text-[var(--docs-ink-muted)] transition-colors hover:border-[var(--docs-accent-border)] hover:bg-[var(--docs-accent-soft)] hover:text-[var(--docs-accent-ink)]"
    >
      {lang === "zh" ? "EN" : "中文"}
    </button>
  );
}
