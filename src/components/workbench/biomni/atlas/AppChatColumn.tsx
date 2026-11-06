"use client";

import { useState } from "react";
import {
  ArrowRightLeft,
  CircleHelp,
  Copy,
  Plus,
  Send,
  Settings2,
  Share2,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";

/**
 * Left-hand chat column of the app page, copied 1:1 from the capture:
 * "Quick Tasks / Untitled Session" topbar, the app welcome message with its four
 * bullets, the feedback row and the composer ("问我任何问题...").
 *
 * Shell strings stay mixed Chinese/English exactly as captured; the app panel is
 * the only fully-English surface.
 */
export function AppChatColumn({
  welcome,
  bullets,
  hint,
}: {
  welcome: string;
  bullets: string[];
  hint: string;
}) {
  const [value, setValue] = useState("");
  const [autoMode, setAutoMode] = useState(false);

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center gap-1.5 border-b border-border px-4 text-sm">
        <span className="truncate font-medium text-muted-foreground">Quick Tasks</span>
        <span className="text-muted-foreground">/</span>
        <span className="truncate font-medium">Untitled Session</span>
        <div className="ml-1 flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            className="inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium transition-colors hover:bg-accent"
          >
            <Share2 className="h-4 w-4" />
            <span className="hidden text-xs sm:inline">分享</span>
          </button>
          <span
            aria-disabled="true"
            title="只有共享项目中的会话可以移交。"
            className="inline-flex cursor-not-allowed items-center justify-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-muted-foreground/70"
          >
            <ArrowRightLeft className="h-4 w-4" />
            <span className="hidden text-xs sm:inline">Transfer</span>
          </span>
          <button
            type="button"
            className="inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium transition-colors hover:bg-accent"
          >
            <Settings2 className="h-4 w-4" />
            <span className="hidden text-xs sm:inline">布局</span>
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-7 pb-6">
        <div className="w-full max-w-[400px] pt-6">
          <p className="text-sm leading-6 text-foreground">{welcome}</p>
          <ul className="mt-5 list-disc space-y-2.5 pl-5 text-sm leading-6 text-foreground">
            {bullets.map((bullet) => (
              <li key={bullet}>{bullet}</li>
            ))}
          </ul>
          <div className="mt-5 flex items-center justify-end gap-4 text-muted-foreground">
            <button type="button" aria-label="有帮助" className="transition-colors hover:text-foreground">
              <ThumbsUp className="h-4 w-4" />
            </button>
            <button type="button" aria-label="没帮助" className="transition-colors hover:text-foreground">
              <ThumbsDown className="h-4 w-4" />
            </button>
            <button type="button" aria-label="复制" className="transition-colors hover:text-foreground">
              <Copy className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <div className="shrink-0 px-7 pb-4">
        <div className="w-full max-w-[400px]">
          <div className="flex items-start gap-2 px-1 pb-1.5 text-[13px] text-muted-foreground">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{hint}</span>
          </div>
          <div className="rounded-2xl border border-border bg-card text-card-foreground shadow-lg">
            <div className="relative">
              {!value ? (
                <div className="pointer-events-none absolute left-4 top-3 text-sm text-muted-foreground">
                  问我任何问题...
                </div>
              ) : null}
              <textarea
                value={value}
                onChange={(event) => setValue(event.target.value)}
                rows={1}
                aria-label="问我任何问题..."
                className="w-full resize-none bg-transparent px-4 pb-1 pt-3 text-sm leading-6 outline-none"
              />
            </div>
            <div className="flex items-center justify-between gap-2 px-2 pb-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <button
                  type="button"
                  aria-label="添加文件到消息"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <Plus className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoMode}
                  aria-label="自动"
                  onClick={() => setAutoMode((open) => !open)}
                  className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors ${autoMode ? "bg-primary" : "bg-input"}`}
                >
                  <span
                    className={`pointer-events-none block h-3 w-3 rounded-full bg-background shadow-sm transition-transform ${autoMode ? "translate-x-3" : "translate-x-0"}`}
                  />
                </button>
                <span className="whitespace-nowrap text-sm text-muted-foreground">自动</span>
                <span title="自动回答澄清问题并批准计划审核。" className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground/70 hover:text-muted-foreground">
                  <CircleHelp className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  className="flex h-7 items-center gap-1 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-muted"
                >
                  <span>Max</span>
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="发送"
                  disabled={!value.trim()}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Send className="h-4 w-4 stroke-[3]" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
