"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

export function CopyPageButton({
  markdown,
  lang = "en",
}: {
  markdown: string;
  lang?: "zh" | "en";
}) {
  const labels =
    lang === "zh"
      ? { copy: "复制本页", copied: "已复制" }
      : { copy: "Copy page", copied: "Copied" };
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--docs-border)] bg-[var(--docs-surface)] px-3 text-[13px] font-medium text-[var(--docs-ink-muted)] transition-colors hover:border-[var(--docs-accent-border)] hover:bg-[var(--docs-muted)] hover:text-[var(--docs-ink)]"
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-[var(--docs-check-icon)]" strokeWidth={2} aria-hidden="true" />
      ) : (
        <Copy className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
      )}
      <span>{copied ? labels.copied : labels.copy}</span>
    </button>
  );
}
