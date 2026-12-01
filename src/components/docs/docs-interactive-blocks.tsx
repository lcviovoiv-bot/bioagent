"use client";

import { useState, type ReactNode } from "react";
import { Check, ChevronRight, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

export function DocsAccordionGroup({
  items,
}: {
  items: { title: string; content: ReactNode }[];
}) {
  const [openSet, setOpenSet] = useState<Set<number>>(() => new Set());

  const toggle = (index: number) => {
    setOpenSet((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  return (
    <div
      data-docs-accordion-group
      className="my-5 divide-y divide-[var(--docs-border)] overflow-hidden rounded-xl border border-[var(--docs-border)] bg-[var(--docs-card)]"
    >
      {items.map((item, idx) => {
        const isOpen = openSet.has(idx);
        return (
          <div key={`${item.title}-${idx}`}>
            <button
              type="button"
              onClick={() => toggle(idx)}
              aria-expanded={isOpen}
              className="flex w-full items-center gap-2.5 px-4 py-3.5 text-left text-[14.5px] font-medium text-[var(--docs-ink)] transition-colors hover:bg-[var(--docs-muted)]/70"
            >
              <ChevronRight
                className={cn(
                  "h-4 w-4 shrink-0 text-[var(--docs-ink-subtle)] transition-transform duration-150",
                  isOpen && "rotate-90 text-[var(--docs-accent)]",
                )}
                strokeWidth={2}
                aria-hidden="true"
              />
              <span>{item.title}</span>
            </button>
            {isOpen ? (
              <div className="border-t border-[var(--docs-border)]/70 bg-[var(--docs-surface)] px-5 py-4 text-[14.5px] leading-7 text-[var(--docs-ink-muted)]">
                {item.content}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function DocsTabs({
  tabs,
}: {
  tabs: { title: string; content: ReactNode }[];
}) {
  const [active, setActive] = useState(0);
  const current = tabs[active] ?? tabs[0];
  if (!current) return null;

  return (
    <div
      data-docs-tabs
      className="my-5 overflow-hidden rounded-xl border border-[var(--docs-border)] bg-[var(--docs-surface)]"
    >
      <div
        role="tablist"
        className="flex flex-wrap items-center gap-1 border-b border-[var(--docs-border)] bg-[var(--docs-card)] px-3 pt-2"
      >
        {tabs.map((tab, idx) => {
          const isSelected = idx === active;
          return (
            <button
              key={`${tab.title}-${idx}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActive(idx)}
              className={cn(
                "border-b-2 px-3 py-2 text-[13px] font-medium transition-colors",
                isSelected
                  ? "border-[var(--docs-accent)] text-[var(--docs-accent)]"
                  : "border-transparent text-[var(--docs-ink-muted)] hover:text-[var(--docs-ink)]",
              )}
            >
              {tab.title}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" className="px-4 py-4">
        {current.content}
      </div>
    </div>
  );
}

export function DocsCodeBlock({
  code,
  language,
}: {
  code: string;
  language?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      data-docs-code-block
      className="group relative my-4 overflow-hidden rounded-2xl border border-[var(--docs-border)] bg-[var(--docs-card)]"
    >
      {language ? (
        <div className="flex items-center justify-between border-b border-[var(--docs-border)]/70 px-4 py-1.5">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--docs-ink-subtle)]">
            {language}
          </span>
          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label={copied ? "Copied code" : "Copy code"}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--docs-ink-subtle)] transition-colors hover:bg-[var(--docs-muted)] hover:text-[var(--docs-ink)]"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[var(--docs-check-icon)]" strokeWidth={2} />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" strokeWidth={1.8} />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={copied ? "Copied code" : "Copy code"}
          className="absolute right-2.5 top-2.5 inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--docs-border)] bg-[var(--docs-surface)] text-[var(--docs-ink-subtle)] transition-colors hover:bg-[var(--docs-muted)] hover:text-[var(--docs-ink)]"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-[var(--docs-check-icon)]" strokeWidth={2} />
          ) : (
            <Copy className="h-3.5 w-3.5" strokeWidth={1.8} />
          )}
        </button>
      )}
      <pre className="overflow-x-auto px-4 py-3.5 font-mono text-[12.5px] leading-6 text-[var(--docs-ink)]">
        <code>{code}</code>
      </pre>
    </div>
  );
}
