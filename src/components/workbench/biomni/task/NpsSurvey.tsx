"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";
import { cn } from "@/lib/utils";

export const NPS_STORAGE_KEY = "bioagent.nps.v1";
export const NPS_SCORES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export type NpsScore = (typeof NPS_SCORES)[number];

/** The report a rating becomes in the existing feedback queue ops already triage. */
export function npsFeedbackBody(score: NpsScore, conversationId?: string) {
  return {
    category: "suggestion",
    title: `NPS ${score}/10`,
    content: `Net promoter score ${score}/10${conversationId ? ` after conversation ${conversationId}` : ""}.`,
  };
}

function readAnswered(): boolean {
  try {
    return window.localStorage.getItem(NPS_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

function remember(state: "answered" | "dismissed") {
  try {
    window.localStorage.setItem(NPS_STORAGE_KEY, state);
  } catch {
    /* private mode: the survey may reappear next visit, nothing else breaks */
  }
}

/**
 * 0-10 recommendation survey above the composer. One answer or dismissal
 * silences it on this browser; the rating itself is filed as feedback.
 */
export function NpsSurvey({ conversationId }: { conversationId?: string }) {
  const { locale } = useI18n();
  const en = locale === "en";
  const [hidden, setHidden] = useState(true);
  const [score, setScore] = useState<NpsScore | null>(null);

  useEffect(() => {
    setHidden(readAnswered());
  }, []);

  if (hidden) return null;

  async function choose(next: NpsScore) {
    setScore(next);
    remember("answered");
    try {
      await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(npsFeedbackBody(next, conversationId)),
      });
    } catch {
      /* the rating is a nicety; never block the chat on it */
    }
    setTimeout(() => setHidden(true), 1600);
  }

  if (score !== null) {
    return (
      <div role="status" className="mx-auto mb-2 w-full max-w-3xl rounded-lg border border-border bg-card px-4 py-3 text-center text-sm text-muted-foreground">
        {en ? "Thanks for your feedback." : "感谢您的反馈。"}
      </div>
    );
  }

  return (
    <div data-testid="nps-survey" className="relative mx-auto mb-2 w-full max-w-3xl rounded-lg border border-border bg-card px-4 py-3">
      <div className="pr-6 text-center text-sm">
        {en ? `How likely are you to recommend ${PRODUCT_NAME_EN} to others?` : `您有多大可能向他人推荐${PRODUCT_NAME_ZH}？`}
      </div>
      <div className="mt-2 flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <span>{en ? "Not at all likely" : "完全不可能"}</span>
        <div role="radiogroup" aria-label={en ? "Recommendation rating" : "推荐评分"} className="flex gap-1">
          {NPS_SCORES.map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={false}
              aria-label={en ? `Rating ${n}` : `评分 ${n}`}
              tabIndex={n === 0 ? 0 : -1}
              onClick={() => void choose(n)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                const nextIndex = Math.min(10, Math.max(0, n + (event.key === "ArrowRight" ? 1 : -1)));
                const group = event.currentTarget.parentElement;
                (group?.children[nextIndex] as HTMLElement | undefined)?.focus();
              }}
              className={cn(
                "h-7 w-7 rounded-md border border-border text-xs text-foreground transition-colors",
                "hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              )}
            >
              {n}
            </button>
          ))}
        </div>
        <span>{en ? "Extremely likely" : "极有可能"}</span>
      </div>
      <button
        type="button"
        aria-label={en ? "Close survey" : "关闭问卷"}
        onClick={() => {
          remember("dismissed");
          setHidden(true);
        }}
        className="absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
