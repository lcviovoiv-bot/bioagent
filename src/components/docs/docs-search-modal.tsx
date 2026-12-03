"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Hash, Search, X } from "lucide-react";
import type { DocSearchEntry } from "@/lib/docs/content";
import type { DocHttpMethod, DocLang } from "@/lib/docs/manifest";
import { docsHref } from "@/lib/runtime/docs-href";
import { cn } from "@/lib/utils";

export type DocsSearchHit = {
  key: string;
  kind: "page" | "heading";
  slug: string;
  href: string;
  title: string;
  subtitle: string;
  method?: DocHttpMethod;
  score: number;
};

/**
 * Pure search function exported for unit testing and shared by the modal UI.
 * Searches all 69 docs across title, summary, breadcrumb, headings, and body snippets.
 */
export function queryDocsIndex(
  index: DocSearchEntry[],
  rawQuery: string,
  docsBase = "/docs",
  limit = 16,
): DocsSearchHit[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return index.slice(0, Math.min(8, limit)).map((entry) => ({
      key: `page:${entry.slug}`,
      kind: "page",
      slug: entry.slug,
      href: docsHref(docsBase, entry.slug),
      title: entry.title,
      subtitle: entry.breadcrumb || entry.summary,
      method: entry.method,
      score: 1,
    }));
  }

  const tokens = query.split(/\s+/).filter(Boolean);
  const hits: DocsSearchHit[] = [];

  for (const entry of index) {
    const titleLower = entry.title.toLowerCase();
    const summaryLower = entry.summary.toLowerCase();
    const crumbLower = entry.breadcrumb.toLowerCase();
    const bodyLower = entry.searchText.toLowerCase();
    const slugLower = entry.slug.toLowerCase();

    const pageMatchesAll = tokens.every(
      (tok) =>
        titleLower.includes(tok) ||
        summaryLower.includes(tok) ||
        crumbLower.includes(tok) ||
        bodyLower.includes(tok) ||
        slugLower.includes(tok),
    );

    if (pageMatchesAll) {
      let score = 10;
      if (titleLower === query) score += 120;
      else if (titleLower.startsWith(query)) score += 80;
      else if (titleLower.includes(query)) score += 60;
      else if (tokens.every((tok) => titleLower.includes(tok))) score += 45;

      if (summaryLower.includes(query)) score += 25;
      if (crumbLower.includes(query)) score += 15;
      if (slugLower.includes(query)) score += 12;

      hits.push({
        key: `page:${entry.slug}`,
        kind: "page",
        slug: entry.slug,
        href: docsHref(docsBase, entry.slug),
        title: entry.title,
        subtitle: entry.breadcrumb || entry.summary,
        method: entry.method,
        score,
      });
    }

    // Also surface matching section headings (like Mintlify `# Heading` results)
    for (const h of entry.headings) {
      const hLower = h.text.toLowerCase();
      if (tokens.every((tok) => hLower.includes(tok) || titleLower.includes(tok)) && tokens.some((tok) => hLower.includes(tok))) {
        let score = 20;
        if (hLower === query) score += 70;
        else if (hLower.includes(query)) score += 45;
        hits.push({
          key: `heading:${entry.slug}#${h.id}`,
          kind: "heading",
          slug: entry.slug,
          href: `${docsHref(docsBase, entry.slug)}#${h.id}`,
          title: h.text,
          subtitle: `${entry.title} › ${h.text}`,
          score,
        });
      }
    }
  }

  hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return hits.slice(0, limit);
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const clean = query.trim();
  if (!clean) return <>{text}</>;
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(${escaped})`, "ig");
  const parts = text.split(re);
  return (
    <>
      {parts.map((part, idx) =>
        part.toLowerCase() === clean.toLowerCase() ? (
          <strong key={idx} className="font-semibold text-[var(--docs-accent)]">
            {part}
          </strong>
        ) : (
          <span key={idx}>{part}</span>
        ),
      )}
    </>
  );
}

const METHOD_BADGE: Record<DocHttpMethod, string> = {
  GET: "bg-[#EDF3FE] text-[#2E4780] border-[#C7D7FF]",
  POST: "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]",
  PUT: "bg-[#F8FBFF] text-[#466CC1] border-[#B5C7FE]",
  PATCH: "bg-[#F8FBFF] text-[#466CC1] border-[#B5C7FE]",
  DELETE: "bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]",
};

export function DocsSearchModal({
  index,
  lang,
  docsBase = "/docs",
}: {
  index: DocSearchEntry[];
  lang: DocLang;
  docsBase?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const hits = useMemo(
    () => queryDocsIndex(index, query, docsBase, 14),
    [index, query, docsBase],
  );

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
  }, []);

  const navigateTo = useCallback(
    (hit: DocsSearchHit) => {
      close();
      router.push(hit.href);
    },
    [close, router],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((prev) => !prev);
      } else if (event.key === "Escape" && open) {
        event.preventDefault();
        close();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, close]);

  useEffect(() => {
    if (open) {
      const id = window.setTimeout(() => inputRef.current?.focus(), 10);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  const safeIndex = Math.min(activeIndex, Math.max(0, hits.length - 1));

  const copy =
    lang === "zh"
      ? {
          trigger: "搜索文档…",
          placeholder: "搜索 69 篇文档、指南与 API…",
          empty: "未找到匹配的文档或章节",
          select: "选择",
          open: "打开",
          close: "关闭",
        }
      : {
          trigger: "Search...",
          placeholder: "Search 69 guides, workflows, and API docs...",
          empty: "No matching docs or headings found",
          select: "Select",
          open: "Open",
          close: "Close",
        };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="docs-search-trigger"
        aria-label={copy.trigger}
        className="flex h-9 w-full max-w-[432px] items-center gap-2.5 rounded-xl border border-[var(--docs-border)] bg-[var(--docs-card)] px-3.5 text-left text-sm text-[var(--docs-ink-subtle)] transition-colors hover:border-[var(--docs-accent-border)] hover:text-[var(--docs-ink)]"
      >
        <Search className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
        <span className="flex-1 truncate">{copy.trigger}</span>
        <kbd className="hidden rounded border border-[var(--docs-border)] bg-[var(--docs-surface)] px-1.5 py-0.5 font-sans text-[11px] font-medium text-[var(--docs-ink-subtle)] sm:inline-block">
          Ctrl K
        </kbd>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.placeholder}
          data-testid="docs-search-modal"
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[10vh] backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div className="w-[640px] max-w-[92vw] overflow-hidden rounded-[20px] border border-[var(--docs-border)] bg-[var(--docs-surface)] shadow-2xl">
            <div className="flex items-center gap-3 border-b border-[var(--docs-border)] px-4 py-3.5">
              <Search
                className="h-4 w-4 shrink-0 text-[var(--docs-ink-subtle)]"
                strokeWidth={1.9}
                aria-hidden="true"
              />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActiveIndex((prev) => (hits.length ? (prev + 1) % hits.length : 0));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActiveIndex((prev) =>
                      hits.length ? (prev - 1 + hits.length) % hits.length : 0,
                    );
                  } else if (e.key === "Enter" && hits[safeIndex]) {
                    e.preventDefault();
                    navigateTo(hits[safeIndex]);
                  }
                }}
                placeholder={copy.placeholder}
                className="w-full bg-transparent text-[15px] text-[var(--docs-ink)] placeholder:text-[var(--docs-ink-subtle)] focus:outline-none"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setActiveIndex(0);
                    inputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="rounded-md p-1 text-[var(--docs-ink-subtle)] hover:bg-[var(--docs-muted)] hover:text-[var(--docs-ink)]"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null}
            </div>

            <div className="max-h-[420px] overflow-y-auto p-2">
              {hits.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-[var(--docs-ink-subtle)]">
                  {copy.empty}
                </p>
              ) : (
                <ul role="listbox" className="space-y-0.5">
                  {hits.map((hit, idx) => {
                    const selected = idx === safeIndex;
                    return (
                      <li key={hit.key} role="option" aria-selected={selected}>
                        <button
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => navigateTo(hit)}
                          className={cn(
                            "flex w-full items-start gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors",
                            selected
                              ? "bg-[var(--docs-accent-soft)] text-[var(--docs-ink)]"
                              : "text-[var(--docs-ink)] hover:bg-[var(--docs-muted)]",
                          )}
                        >
                          {hit.kind === "heading" ? (
                            <Hash
                              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--docs-ink-subtle)]"
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                          ) : (
                            <FileText
                              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--docs-ink-subtle)]"
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              {hit.method ? (
                                <span
                                  className={cn(
                                    "inline-flex shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none",
                                    METHOD_BADGE[hit.method],
                                  )}
                                >
                                  {hit.method === "DELETE" ? "DEL" : hit.method}
                                </span>
                              ) : null}
                              <span className="truncate text-[14px] font-medium">
                                <HighlightMatch text={hit.title} query={query} />
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-xs text-[var(--docs-ink-subtle)]">
                              <HighlightMatch text={hit.subtitle} query={query} />
                            </p>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[var(--docs-border)] bg-[var(--docs-card)] px-4 py-2.5 text-[11px] text-[var(--docs-ink-subtle)]">
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <kbd className="rounded border border-[var(--docs-border)] bg-[var(--docs-surface)] px-1 py-0.5 font-mono text-[10px]">
                    ↑
                  </kbd>
                  <kbd className="rounded border border-[var(--docs-border)] bg-[var(--docs-surface)] px-1 py-0.5 font-mono text-[10px]">
                    ↓
                  </kbd>
                  <span>{copy.select}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <kbd className="rounded border border-[var(--docs-border)] bg-[var(--docs-surface)] px-1.5 py-0.5 font-mono text-[10px]">
                    ↵
                  </kbd>
                  <span>{copy.open}</span>
                </span>
              </div>
              <span className="inline-flex items-center gap-1.5">
                <kbd className="rounded border border-[var(--docs-border)] bg-[var(--docs-surface)] px-1.5 py-0.5 font-mono text-[10px]">
                  Esc
                </kbd>
                <span>{copy.close}</span>
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
