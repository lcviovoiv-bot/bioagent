"use client";

import { useEffect, useState } from "react";
import { Loader2, ShieldCheck, X } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { useI18n } from "@/lib/i18n";

type Review = {
  approach: string[];
  materials: string[];
  hallucinations: string[];
  limitations: string[];
};

const SECTIONS: { key: keyof Review; title: string }[] = [
  { key: "approach", title: "Approach" },
  { key: "materials", title: "Materials" },
  { key: "hallucinations", title: "Hallucinations" },
  { key: "limitations", title: "Limitations" },
];

export function ScienceReviewDialog({
  conversationId,
  messageId,
  onClose,
}: {
  conversationId: string;
  messageId: string;
  onClose: () => void;
}) {
  const { locale } = useI18n();
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setReview(null);
    void (async () => {
      try {
        const response = await fetch("/api/science-review", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ conversationId, messageId }),
          signal: controller.signal,
        });
        const body = (await response.json().catch(() => ({}))) as { review?: Review; error?: string };
        if (!response.ok || !body.review) throw new Error(body.error || "review_failed");
        if (!controller.signal.aborted) setReview(body.review);
      } catch (caught) {
        if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "review_failed");
      }
    })();
    return () => controller.abort();
  }, [attempt, conversationId, messageId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" role="presentation" onMouseDown={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label={locale === "en" ? "Scientific review" : "科学评审"}
        className="flex max-h-[calc(100vh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between border-b border-border px-5 py-4">
          <div>
            <p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" /> Scientific review</p>
            <p className="mt-1 text-xs text-muted-foreground">Independent review of this session&apos;s approach, materials, claims and limits.</p>
          </div>
          <button type="button" onClick={onClose} aria-label={locale === "en" ? "Close" : "关闭"} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {!review && !error ? (
            <div className="flex items-center gap-3 py-10 text-sm text-muted-foreground" role="status">
              <Loader2 className="h-4 w-4 animate-spin" />
              Running scientific review…
            </div>
          ) : error ? (
            <div className="space-y-3 py-6" role="alert">
              <p className="text-sm text-destructive">Scientific review failed: {error}</p>
              <button type="button" onClick={() => setAttempt((value) => value + 1)} className="rounded border border-border px-3 py-1.5 text-sm hover:bg-accent">
                Retry
              </button>
            </div>
          ) : review ? (
            <div className="space-y-5">
              {SECTIONS.map((section) => {
                const items = review[section.key];
                return (
                  <section key={section.key}>
                    <h3 className="text-sm font-semibold">{section.title}</h3>
                    {items.length === 0 ? (
                      <p className="mt-1 text-sm text-muted-foreground">{locale === "en" ? "No findings." : "没有发现问题。"}</p>
                    ) : (
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-6 text-foreground">
                        {items.map((item, index) => <li key={section.key + index}>{item}</li>)}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
