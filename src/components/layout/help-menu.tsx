"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, GraduationCap, Hash, MessageCircleQuestion, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { T } from "@/lib/i18n";

const ITEMS = [
  { href: "/docs", label: "文档", hint: "功能、API 与常见问题", icon: BookOpen },
  { href: "/docs/quickstart", label: "观看教程", hint: "五分钟走完一遍", icon: GraduationCap },
  { href: "https://bioagent.cloud/docs/faq", label: "常见问题", hint: "能力边界与计费", icon: MessageCircleQuestion, external: true },
  { href: "/capabilities", label: "能力目录", hint: "已上线的分析流程", icon: Hash },
] as const;

/**
 * Help entry point. Same four destinations as the reference product's help
 * menu (docs / tutorial / FAQ / capability catalogue), rendered as a plain
 * button + popover so it drops into both the public nav and the workbench
 * header without pulling in a menu primitive.
 */
export function HelpMenu({ className, align = "end" }: { className?: string; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(
          "inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-sm transition-colors",
          open ? "text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
      >
        <T>{"帮助"}</T><ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} aria-hidden />
      </button>

      {open ? (
        <div
          role="menu"
          className={cn(
            "absolute z-50 mt-2 w-60 overflow-hidden rounded-xl border border-border bg-popover p-1.5 shadow-lg",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <a
                key={item.href}
                href={item.href}
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-muted"
              >
                <Icon className="mt-0.5 size-4 shrink-0 text-sky-700 dark:text-sky-400" aria-hidden />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-foreground"><T>{item.label}</T></span>
                  <span className="block truncate text-[11px] text-muted-foreground"><T>{item.hint}</T></span>
                </span>
              </a>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
