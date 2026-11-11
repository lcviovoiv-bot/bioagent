"use client";

import { useState } from "react";

export function CopyPageButton({ markdown, lang = "en" }: { markdown: string; lang?: "zh" | "en" }) {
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
      className="float-right ml-4 inline-flex h-9 items-center gap-2 rounded-lg border border-[#E1E5EE] bg-[#FFFFFF] px-3 text-[13px] text-[#61666B] hover:bg-[#F1F3F5]"
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <rect x="8" y="8" width="12" height="12" rx="2" />
        <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
      </svg>
      {copied ? labels.copied : labels.copy}
    </button>
  );
}