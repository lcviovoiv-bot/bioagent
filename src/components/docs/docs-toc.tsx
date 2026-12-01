"use client";

import { useEffect, useState } from "react";
import type { DocLang } from "@/lib/docs/manifest";
import { cn } from "@/lib/utils";

export type TocItem = {
  id: string;
  text: string;
  level?: 2 | 3;
};

export function DocsToc({
  items,
  lang,
}: {
  items: TocItem[];
  lang: DocLang;
}) {
  const [activeId, setActiveId] = useState<string>(items[0]?.id ?? "");

  useEffect(() => {
    setActiveId(items[0]?.id ?? "");
    if (items.length === 0 || typeof IntersectionObserver === "undefined") return;

    const elements = items
      .map((item) => document.getElementById(item.id))
      .filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target?.id) {
          setActiveId(visible[0].target.id);
        }
      },
      {
        rootMargin: "-116px 0px -65% 0px",
        threshold: [0, 1],
      },
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [items]);

  if (items.length === 0) return null;

  return (
    <div className="sticky top-[132px] max-h-[calc(100vh-152px)] overflow-y-auto pr-2">
      <p className="docs-mono-label mb-3">
        {lang === "zh" ? "本页目录" : "ON THIS PAGE"}
      </p>
      <ul className="border-l border-[var(--docs-border)] text-[13px]">
        {items.map((item) => {
          const active = item.id === activeId;
          const isH3 = item.level === 3;
          return (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                onClick={() => setActiveId(item.id)}
                style={active ? { background: "var(--docs-toc-glow)" } : undefined}
                className={cn(
                  "block py-1.5 pr-2 leading-[1.35] transition-colors",
                  isH3 ? "pl-6 text-[12.5px]" : "pl-3.5",
                  active
                    ? "-ml-[1px] border-l-2 border-[var(--docs-accent)] font-medium text-[var(--docs-ink)]"
                    : "text-[var(--docs-ink-subtle)] hover:text-[var(--docs-ink)]",
                )}
              >
                {item.text}
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
