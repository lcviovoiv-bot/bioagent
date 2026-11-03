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
    line = line.replace(/^>\s*\[card\]\s*/i, "> ");
    line = line.replace(/\[card\]\s*/gi, "");

    // Mintlify callout markers that carry no meaning here.
    line = line.replace(/^>\s*\[(note|tip|warning|info|check)\]\s*/i, "> ");

    out.push(line);
  }

  // Collapse 3+ blank lines.
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimStart();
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
    return { item, lang, markdown: normalizeMarkdown(requested), fallback: false };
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
