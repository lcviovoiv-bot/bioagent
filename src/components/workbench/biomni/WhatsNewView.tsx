"use client";

import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";

type Slide = {
  title: string;
  image?: string | string[];
  body: ReactNode;
};

const SLIDES: Slide[] = [
  {
    title: "Chemistry workflows and Adaptive model mode",
    body: (
      <>
        <p>
          BioAgent now supports interactive chemical structure previews inside tables and grids, plus an inline
          molecule editor so you can draw or edit compounds and send them directly to your task.
        </p>
        <p>
          Choose <strong>Adaptive</strong> in the model selector to let BioAgent automatically match a faster model to
          quick questions and edits while reserving high-reasoning models for complex multi-step analyses.
        </p>
      </>
    ),
  },
  {
    title: "Edit and refine slides directly in BioAgent",
    image: "/images/whats-new/slide1.png",
    body: (
      <>
        <p>
          Your slides now open as an editable deck in the task&apos;s <strong>Deck</strong> tab. Fix the wording
          and polish the details without downloading a file or starting a new chat.
        </p>
        <p>
          Click <strong>Edit</strong> (the pencil icon), then double-click text on the slide to rewrite it. Click{" "}
          <strong>Save</strong> when you&apos;re ready. Select a title or label and use the side panel to adjust its
          size or color. Use <strong>Undo</strong> and <strong>Redo</strong> as you go, then click{" "}
          <strong>Save</strong>.
        </p>
      </>
    ),
  },
  {
    title: "Point BioAgent to the change you want",
    image: ["/images/whats-new/slide2a.png", "/images/whats-new/slide2b.png"],
    body: (
      <>
        <p>
          Give feedback directly on the slide. Select the element you mean instead of describing where to find it.
        </p>
        <p>
          Click <strong>Comment</strong> (the speech bubble), select an element and describe the change. Try selecting
          a finding and asking, &quot;Add the replicate count to this finding.&quot; Your request goes to the chat with
          the selected element attached, so BioAgent knows exactly which part of the slide to update.
        </p>
        <p>
          Prepare your talk with speaker notes, then click <strong>Present</strong> for full-screen slides.
        </p>
        <p>
          To share your deck outside BioAgent, open <strong>Export</strong> in the task&apos;s <strong>Deck</strong>{" "}
          tab and choose <strong>PowerPoint (.pptx)</strong> or <strong>PDF (print dialog)</strong>.
        </p>
      </>
    ),
  },
  {
    title: "Polish your figures without rerunning the analysis",
    image: "/images/whats-new/slide3.png",
    body: (
      <>
        <p>
          Open an SVG from your task&apos;s results and click <strong>Edit</strong> (the pencil icon). Select a label,
          then rewrite it in the side panel&apos;s <strong>Text</strong> field or adjust its size and color. Select a
          shape to change its fill or outline. Click <strong>Save</strong> when you&apos;re ready, then use{" "}
          <strong>Download</strong> to save an SVG or PNG.
        </p>
        <p>
          Text saved as shapes can&apos;t be rewritten. To update a figure already embedded in a deck, ask BioAgent to
          rebuild the deck after saving.
        </p>
      </>
    ),
  },
];

export function WhatsNewView({ onClose }: { onClose?: () => void } = {}) {
  const [page, setPage] = useState(0);
  const slide = SLIDES[page];
  const images = slide.image ? (Array.isArray(slide.image) ? slide.image : [slide.image]) : [];

  return (
    <div className="flex min-h-full items-center justify-center bg-black/40 p-4 sm:p-8">
      <section
        role="dialog"
        aria-modal="true"
        aria-label="What's New"
        className="relative flex max-h-[calc(100vh-2rem)] w-full max-w-[684px] flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
      >
        <div className="flex items-start justify-between px-7 pt-6">
          <div>
            <h1 className="font-serif text-2xl leading-tight text-foreground">What&apos;s New</h1>
            <p className="mt-3 text-xs text-muted-foreground">
              November 23, 2026 <span className="mx-1">·</span>{" "}
              <Link
                href="/docs/whats-new"
                onClick={onClose}
                className="underline decoration-dotted underline-offset-4 hover:text-foreground"
              >
                View all updates
              </Link>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-2 px-7 pt-4">
          <div
            role="progressbar"
            aria-label="Changelog progress"
            aria-valuemin={1}
            aria-valuemax={SLIDES.length}
            aria-valuenow={page + 1}
            className="flex flex-1 gap-1.5"
          >
            {SLIDES.map((_, index) => (
              <span
                key={index}
                className={
                  "h-1 flex-1 rounded-full " + (index <= page ? "bg-primary" : "bg-muted")
                }
              />
            ))}
          </div>
          <span className="w-12 text-right text-xs tabular-nums text-muted-foreground">
            {page + 1} of {SLIDES.length}
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-7 pb-4 pt-3">
          <h2 className="font-serif text-xl leading-snug text-foreground">{slide.title}</h2>
          <div className="mt-3 space-y-3 text-sm leading-6 text-foreground [&_strong]:font-semibold">
            {slide.body}
          </div>
          {images.map((src) => (
            <button
              key={src}
              type="button"
              aria-label="View Changelog screenshot full size"
              className="mt-3 block w-full overflow-hidden rounded border border-border bg-white p-0 text-left"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" className="w-full" />
            </button>
          ))}
        </div>

        <div className="flex flex-shrink-0 items-center justify-between px-7 pb-6 pt-3">
          <button
            type="button"
            aria-label="Previous update"
            onClick={() => setPage((value) => Math.max(0, value - 1))}
            disabled={page === 0}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" /> Previous
          </button>
          {page < SLIDES.length - 1 ? (
            <button
              type="button"
              aria-label="Next update"
              onClick={() => setPage((value) => Math.min(SLIDES.length - 1, value + 1))}
              className="inline-flex h-9 items-center gap-1 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
            >
              Next <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 items-center gap-1 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
            >
              Got it <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
