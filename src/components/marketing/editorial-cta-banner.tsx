import Link from "next/link";
import { ArrowRight } from "lucide-react";

export function EditorialCtaBanner({
  headline,
  ctaLabel,
  ctaHref = "/register",
  secondaryLabel,
  secondaryHref,
}: {
  headline: string;
  ctaLabel: string;
  ctaHref?: string;
  secondaryLabel?: string;
  secondaryHref?: string;
}) {
  return (
    <section className="relative mt-16 overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-[#F9FAFB] via-[#FFFFFF] to-[#EDF3FE]/70 px-6 py-14 text-center sm:px-12">
      {/* Subtle scientific contour artwork left & right (mirroring Biomni bottom banner aesthetic in BioAgent palette) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 280 220"
        className="pointer-events-none absolute -left-8 -top-6 h-56 w-64 text-[#4176E6]/15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <circle cx="80" cy="80" r="56" strokeDasharray="3 4" />
        <circle cx="80" cy="80" r="34" />
        <path d="M24 165 C 70 110, 145 140, 210 70" />
        <path d="M10 190 C 80 140, 160 175, 250 115" strokeDasharray="2 3" />
        <circle cx="155" cy="112" r="4" fill="currentColor" />
        <circle cx="210" cy="70" r="3.5" fill="currentColor" />
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 280 220"
        className="pointer-events-none absolute -bottom-6 -right-8 h-56 w-64 text-[#4176E6]/15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      >
        <path d="M40 180 Q 110 40, 200 120 T 270 50" />
        <path d="M20 150 Q 120 75, 195 145 T 265 95" strokeDasharray="3 4" />
        <ellipse cx="205" cy="125" rx="46" ry="26" transform="rotate(-18 205 125)" />
        <circle cx="135" cy="96" r="4" fill="currentColor" />
        <circle cx="235" cy="138" r="3.5" fill="currentColor" />
      </svg>

      <div className="relative mx-auto max-w-2xl">
        <h2 className="font-display text-2xl font-semibold italic tracking-tight text-foreground sm:text-3xl">
          {headline}
        </h2>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href={ctaHref}
            className="inline-flex items-center gap-1.5 rounded-full bg-foreground px-6 py-2.5 text-sm font-medium text-background transition-opacity hover:opacity-90"
          >
            {ctaLabel}
            <ArrowRight className="h-4 w-4" />
          </Link>
          {secondaryLabel && secondaryHref ? (
            <Link
              href={secondaryHref}
              className="inline-flex items-center rounded-full border border-border bg-background px-5 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-accent"
            >
              {secondaryLabel}
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}
