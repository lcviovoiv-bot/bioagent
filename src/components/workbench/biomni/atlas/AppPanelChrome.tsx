"use client";

import { ChevronLeft, ChevronRight, LayoutGrid, X } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Workbench chrome around an app surface, copied from the capture:
 * a 56px top spacer, the app tab strip (active tab with the lime underline and the
 * close affordance at the far right), the breadcrumb row, then the app viewport.
 * The weights panel is scoped to the viewport below the breadcrumb, exactly as the
 * reference app's fixed panel was scoped to its iframe.
 */
export function AppPanelChrome({
  tabTitle,
  breadcrumb,
  closeHref = "/new",
  onClose,
  children,
}: {
  tabTitle: string;
  breadcrumb: string;
  closeHref?: string;
  /** When provided the close affordances collapse the panel instead of navigating away. */
  onClose?: () => void;
  children: ReactNode;
}) {
  return (
    <section className="flex h-full min-h-0 w-full flex-col border-l border-border bg-[#F9FAFB]">
      <div className="flex h-[42px] shrink-0 items-stretch border-b border-[#E1E5EE] bg-[#F9FAFB]">
        <div className="relative flex items-center gap-2 border-r border-[#E1E5EE] bg-[#F5F6F7] px-3">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-primary">
            <LayoutGrid className="h-3 w-3 text-primary-foreground" strokeWidth={2.5} />
          </span>
          <span className="max-w-[164px] truncate text-[12.5px] font-medium text-[#0F1115]">
            {tabTitle}
          </span>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label={`关闭 ${tabTitle}`}
              className="ml-1 rounded p-0.5 text-[#61666B] transition-colors hover:bg-[#F1F3F5] hover:text-[#0F1115]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <a
              href={closeHref}
              aria-label={`关闭 ${tabTitle}`}
              className="ml-1 rounded p-0.5 text-[#61666B] transition-colors hover:bg-[#F1F3F5] hover:text-[#0F1115]"
            >
              <X className="h-3.5 w-3.5" />
            </a>
          )}
          <span className="absolute inset-x-0 bottom-0 h-[2px] bg-primary" />
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭应用"
            className="ml-auto mr-3 self-center rounded p-1 text-[#61666B] transition-colors hover:bg-[#F1F3F5] hover:text-[#0F1115]"
          >
            <X className="h-4 w-4" />
          </button>
        ) : (
          <a
            href={closeHref}
            aria-label="关闭应用"
            className="ml-auto mr-3 self-center rounded p-1 text-[#61666B] transition-colors hover:bg-[#F1F3F5] hover:text-[#0F1115]"
          >
            <X className="h-4 w-4" />
          </a>
        )}
      </div>
      <div className="flex h-[38px] shrink-0 items-center gap-1 border-b border-[#E1E5EE] bg-[#F5F6F7] px-3 text-[12.5px] text-[#61666B]">
        <button type="button" aria-label="Go back" title="Go back" disabled className="rounded p-1 opacity-40">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button type="button" aria-label="Go forward" title="Go forward" disabled className="rounded p-1 opacity-40">
          <ChevronRight className="h-4 w-4" />
        </button>
        <span className="ml-1 truncate">{breadcrumb}</span>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">{children}</div>
    </section>
  );
}
