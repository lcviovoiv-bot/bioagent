"use client";

/**
 * Collapsed navigation for small viewports.
 *
 * The public header renders its links as a wrapping row; below `lg` that row
 * either overflows or wraps into three lines under the logo. This component
 * takes over there: a single menu button (accessible name "Open menu") opens a
 * full-height panel with the same links and a visible close control.
 *
 * It is a client component only because of the open/closed state — the links
 * themselves stay in `public-site.tsx`, which is the single place that decides
 * what the public nav contains.
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { T, useI18n } from "@/lib/i18n";

export type PublicMenuLink = { href: string; label: string; id: string };

export function PublicMenu({
  links,
  current,
}: {
  links: readonly PublicMenuLink[];
  current?: string;
}) {
  // Language comes from the provider rather than a prop: the accessible name is
  // what parity evidence reads, so a hardcoded Chinese aria-label would make the
  // English UI report a missing control.
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const label = locale === "en" ? "Open menu" : "打开菜单";
  const closeLabel = locale === "en" ? "Close" : "关闭";

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border text-foreground lg:hidden"
      >
        <span aria-hidden="true" className="flex flex-col gap-[3px]">
          <span className="block h-[2px] w-4 bg-current" />
          <span className="block h-[2px] w-4 bg-current" />
          <span className="block h-[2px] w-4 bg-current" />
        </span>
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-background px-5 pb-8 pt-16 lg:hidden">
          <button
            type="button"
            aria-label={closeLabel}
            onClick={() => setOpen(false)}
            className="absolute right-5 top-5 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border text-lg leading-none text-muted-foreground"
          >
            ×
          </button>
          <nav aria-label={locale === "en" ? "Public pages" : "公开页面"} className="flex flex-col gap-1 text-base">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                aria-current={current === link.id ? "page" : undefined}
                className={
                  current === link.id
                    ? "py-3 font-medium text-foreground"
                    : "py-3 text-muted-foreground"
                }
              >
                <T>{link.label}</T>
              </Link>
            ))}
          </nav>
        </div>
      )}
    </>
  );
}
