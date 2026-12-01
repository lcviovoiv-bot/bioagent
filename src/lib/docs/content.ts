import fs from "node:fs";
import path from "node:path";
import { cache } from "react";
import {
  DEFAULT_DOC_SLUG,
  DOC_ORDER,
  canonicalDocSlug,
  findDoc,
  type DocHttpMethod,
  type DocItem,
  type DocLang,
  type DocsTab,
} from "./manifest";

/**
 * Markdown bodies live under `docs/biomni-rebuild/`:
 * - English: `phylo-lab-docs/`
 * - Chinese: `phylo-lab-docs-zh/`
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

export function slugifyHeading(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, "")
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
  return slug || "section";
}

export type TocHeading = {
  id: string;
  text: string;
  level: 2 | 3;
};

/**
 * Extracts `##` and `###` headings outside fenced code blocks with deduplicated
 * anchor IDs matching `DocMarkdown`.
 */
export function extractHeadings(markdown: string): TocHeading[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: TocHeading[] = [];
  const seen = new Map<string, number>();
  let inFence = false;
  let fenceChar = "";

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;

    const match = line.match(/^(#{2,3})\s+(.+)$/);
    if (!match) continue;
    const level = match[1].length as 2 | 3;
    const raw = match[2]
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_`~]/g, "")
      .trim();
    if (!raw) continue;
    const base = slugifyHeading(raw);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const id = count === 0 ? base : `${base}-${count + 1}`;
    out.push({ id, text: raw, level });
  }
  return out;
}

/**
 * Splits a markdown doc into its optional leading `# Title`, optional leading
 * subtitle blockquote (`> Subtitle`), and body markdown.
 */
export function splitDocHeader(markdown: string): {
  title?: string;
  subtitle?: string;
  body: string;
} {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let idx = 0;
  while (idx < lines.length && lines[idx].trim() === "") idx += 1;

  let title: string | undefined;
  if (lines[idx]?.startsWith("# ")) {
    title = lines[idx].slice(2).trim();
    idx += 1;
    while (idx < lines.length && lines[idx].trim() === "") idx += 1;
  }

  let subtitle: string | undefined;
  // Match a simple subtitle blockquote (`> text`) — NOT a callout/card/accordion/tab/step directive
  if (
    lines[idx]?.startsWith("> ") &&
    !/^>\s*\[(?:!|card|accordion|tab|step)/i.test(lines[idx])
  ) {
    const quoteLines: string[] = [];
    while (idx < lines.length && lines[idx].startsWith(">")) {
      quoteLines.push(lines[idx].replace(/^>\s?/, "").trim());
      idx += 1;
    }
    subtitle = quoteLines.filter(Boolean).join(" ");
    while (idx < lines.length && lines[idx].trim() === "") idx += 1;
  }

  return {
    title,
    subtitle,
    body: lines.slice(idx).join("\n").trimStart(),
  };
}

/**
 * Normalizes raw scraped/authored markdown while PRESERVING semantic Mintlify
 * directives (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`, `> [card]`,
 * `> [accordion]`, `> [tab]`, `> [step]`) so `DocMarkdown` renders them cleanly.
 */
export function normalizeMarkdown(raw: string): string {
  let text = raw.replace(/\r\n/g, "\n");

  // Drop leading Mintlify "> ## Documentation Index" banner if present
  text = text.replace(/^>\s*##\s+Documentation Index[\s\S]*?(?=\n# )/m, "");

  // Drop trailing Mintlify footer if present
  text = text.replace(
    /\n*This documentation is built and hosted on \[Mintlify\][^\n]*\s*$/m,
    "",
  );

  // Strip Mintlify `theme={null}` fence metadata
  text = text.replace(/```([a-zA-Z0-9_+-]+)\s+theme=\{null\}/g, "```$1");

  // Remove translation-pending marker (the page shell renders the banner)
  const visible = text
    .split("\n")
    .filter((line) => !line.includes(ZH_TRANSLATION_PENDING_MARKER));

  return visible.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export type DocPage = {
  item: DocItem;
  lang: DocLang;
  markdown: string;
  /** True when the requested language had no file and English was used. */
  fallback: boolean;
};

export const getDocPage = cache((slug: string, lang: DocLang): DocPage | null => {
  const canonical = canonicalDocSlug(slug);
  const item = findDoc(canonical);
  if (!item) return null;

  const requested = readBody(canonical, lang);
  if (requested) {
    const pending = lang === "zh" && !hasRealChineseTranslation(requested);
    return { item, lang, markdown: normalizeMarkdown(requested), fallback: pending };
  }

  const english = readBody(canonical, "en");
  if (english) {
    return { item, lang: "en", markdown: normalizeMarkdown(english), fallback: true };
  }

  return null;
});

export function firstDocSlug(): string {
  return DEFAULT_DOC_SLUG;
}

export function docCount(): number {
  return DOC_ORDER.length;
}

export type DocSearchEntry = {
  slug: string;
  title: string;
  summary: string;
  tab: DocsTab;
  breadcrumb: string;
  method?: DocHttpMethod;
  headings: { id: string; text: string }[];
  /** Compact plain-text snippet corpus for instant client-side search. */
  searchText: string;
};

function markdownToPlainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/````[\s\S]*?````/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^>\s*\[[^\]]+\]\s*/gm, " ")
    .replace(/[#>*_`~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const searchIndexCache = new Map<DocLang, DocSearchEntry[]>();

export function getDocsSearchIndex(lang: DocLang): DocSearchEntry[] {
  const cached = searchIndexCache.get(lang);
  if (cached) return cached;

  const entries: DocSearchEntry[] = DOC_ORDER.map((item) => {
    const page = getDocPage(item.slug, lang);
    const md = page?.markdown ?? "";
    const headings = extractHeadings(md).map(({ id, text }) => ({ id, text }));
    const plain = markdownToPlainText(md).slice(0, 1400);
    return {
      slug: item.slug,
      title: item.title[lang],
      summary: item.summary?.[lang] ?? "",
      tab: item.tab,
      breadcrumb: item.breadcrumb[lang].join(" › "),
      method: item.method,
      headings,
      searchText: plain,
    };
  });

  searchIndexCache.set(lang, entries);
  return entries;
}

/**
 * Generates the machine-readable `/docs/llms.txt` index for all 69 canonical pages.
 */
export function buildLlmsTxt(origin = "https://bioagent.cloud"): string {
  const base = origin.replace(/\/+$/, "");
  const lines = [
    "# BioAgent Help Center",
    "",
    "> Complete documentation index for BioAgent — the AI research workspace for biomedical science.",
    "",
  ];
  for (const item of DOC_ORDER) {
    const desc = item.summary?.en ? `: ${item.summary.en}` : "";
    lines.push(`- [${item.title.en}](${base}/docs/${item.slug})${desc}`);
  }
  lines.push("");
  lines.push("## Full text");
  lines.push("");
  lines.push(`- [Full documentation corpus](${base}/docs/llms-full.txt)`);
  lines.push("");
  return lines.join("\n");
}

/**
 * Generates the machine-readable `/docs/llms-full.txt` full corpus for all 69 pages.
 */
export function buildLlmsFullTxt(origin = "https://bioagent.cloud"): string {
  const base = origin.replace(/\/+$/, "");
  const sections: string[] = [
    "# BioAgent Help Center",
    "",
    `> Complete documentation corpus. For an index of all ${DOC_ORDER.length} pages, see ${base}/docs/llms.txt.`,
    "",
  ];

  for (const item of DOC_ORDER) {
    const page = getDocPage(item.slug, "en");
    if (!page) continue;
    sections.push(`<!-- Page: ${item.slug} -->`);
    sections.push(`Source: ${base}/docs/${item.slug}`);
    sections.push("");
    sections.push(page.markdown);
    sections.push("\n---\n");
  }

  return sections.join("\n");
}
