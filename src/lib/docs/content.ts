import fs from "node:fs";
import path from "node:path";
import { cache } from "react";
import {
  DEFAULT_DOC_SLUG,
  DOC_ORDER,
  findDoc,
  type DocItem,
  type DocLang,
} from "./manifest";

/**
 * Markdown bodies live in the repo's reference tree rather than under `src/`.
 * English is the scraped original (phylo-lab-docs); Chinese is the maintained
 * translation (phylo-lab-docs-zh). When a Chinese page is missing, the reader
 * falls back to the English version so no page 404s.
 * `next.config.ts` traces both directories into the serverless bundle.
 */
const CONTENT_ROOT = path.join(process.cwd(), "docs", "biomni-rebuild");

const LANG_DIR: Record<DocLang, string> = {
  en: "phylo-lab-docs",
  zh: "phylo-lab-docs-zh",
};

/** Explicit marker written into a zh body that is still the English original. */
export const ZH_TRANSLATION_PENDING_MARKER = "本页中文译文暂未完成，以下为英文原文。";

const CJK_RE = /[\u4e00-\u9fff]/;

/** True when a zh body carries real Chinese copy (the marker is not copy). */
function hasRealChineseTranslation(markdown: string): boolean {
  return CJK_RE.test(markdown.split(ZH_TRANSLATION_PENDING_MARKER).join(""));
}

function readBody(slug: string, lang: DocLang): string | null {
  const file = path.join(CONTENT_ROOT, LANG_DIR[lang], `${slug}.md`);
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/**
 * The scrape kept Mintlify's own furniture (index banner, `[card]` markers).
 * Strip the parts that are meaningless once the page lives in our shell.
 */
export function normalizeMarkdown(raw: string): string {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let index = 0;

  // Drop the leading "> ## Documentation Index" blockquote banner.
  while (index < lines.length && lines[index].trim() === "") index += 1;
  if (lines[index]?.startsWith(">")) {
    while (index < lines.length && lines[index].startsWith(">")) index += 1;
    while (index < lines.length && lines[index].trim() === "") index += 1;
  }

  for (; index < lines.length; index += 1) {
    let line = lines[index];

    // Mintlify card rows: "> [card] [Title](url) — copy"

    // Mintlify callout markers that carry no meaning here.
    line = line.replace(/^>\s*\[(note|tip|warning|info|check)\]\s*/i, "> ");

    out.push(line);
  }

  // Drop the explicit "translation pending" marker: the page shell renders the
  // notice itself, so the marker must not be duplicated inside the article.
  const visible = out.filter((line) => !line.includes(ZH_TRANSLATION_PENDING_MARKER));

  // Collapse 3+ blank lines.
  return visible.join("\n").replace(/\n{3,}/g, "\n\n").trimStart();
}

export type DocPage = {
  item: DocItem;
  lang: DocLang;
  markdown: string;
  /** True when the requested language had no file and English was used. */
  fallback: boolean;
};

export const getDocPage = cache((slug: string, lang: DocLang): DocPage | null => {
  const item = findDoc(slug);
  if (!item) return null;

  const requested = readBody(slug, lang);
  if (requested) {
    // A zh body that is still the English original (or carries the explicit
    // pending marker) is an honest fallback, not a translation.
    const pending = lang === "zh" && !hasRealChineseTranslation(requested);
    return { item, lang, markdown: normalizeMarkdown(requested), fallback: pending };
  }

  const english = readBody(slug, "en");
  if (english) {
    return { item, lang: "en", markdown: normalizeMarkdown(english), fallback: true };
  }

  return null;
});

export function firstDocSlug(): string {
  return DEFAULT_DOC_SLUG;
}

/** Total page count, used on the docs landing strip. */
export function docCount(): number {
  return DOC_ORDER.length;
}
