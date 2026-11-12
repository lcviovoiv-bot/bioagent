"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, FileText, Image as ImageIcon, X } from "lucide-react";
import {
  UPLOAD_PROGRESS_EVENT,
  type UploadProgressEvent,
  type UploadProgressPhase,
} from "@/lib/uploads/progress-events";
import { cn } from "@/lib/utils";
import { T } from "@/lib/i18n";
import { isImageAttachmentName } from "@/lib/uploads/paste-image";

type Item = { name: string; phase: UploadProgressPhase; percent: number; error?: string };

export function UploadProgressPanel() {
  const [items, setItems] = useState<Item[]>([]);
  const [open, setOpen] = useState(true);
  const clearTimer = useRef<number | null>(null);

  useEffect(() => {
    const onProgress = (event: Event) => {
      const detail = (event as CustomEvent<UploadProgressEvent>).detail;
      if (!detail?.name) return;
      setOpen(true);
      setItems((prev) => {
        const index = prev.findIndex((item) => item.name === detail.name);
        const next = index >= 0 ? [...prev] : [...prev, { name: detail.name, phase: "start" as const, percent: 0 }];
        const target = index >= 0 ? index : next.length - 1;
        next[target] = {
          ...next[target],
          phase: detail.phase,
          percent: detail.percent ?? (detail.phase === "done" ? 100 : next[target].percent),
          error: detail.error,
        };
        return next;
      });
    };
    window.addEventListener(UPLOAD_PROGRESS_EVENT, onProgress);
    return () => window.removeEventListener(UPLOAD_PROGRESS_EVENT, onProgress);
  }, []);

  const active = items.filter((item) => item.phase === "start" || item.phase === "progress").length;

  useEffect(() => {
    if (clearTimer.current) window.clearTimeout(clearTimer.current);
    if (items.length > 0 && active === 0) {
      clearTimer.current = window.setTimeout(() => setItems([]), 2400);
    }
    return () => {
      if (clearTimer.current) window.clearTimeout(clearTimer.current);
    };
  }, [items.length, active]);

  if (!items.length) return null;

  return (
    <div className="fixed bottom-4 right-4 z-[70] w-[390px] max-w-[calc(100vw-24px)] rounded-2xl border border-border bg-card p-4 shadow-2xl">
      <div className="mb-3 flex items-center gap-2">
        <button type="button" onClick={() => setOpen((value) => !value)} className="flex items-center gap-2 text-left">
          <span className="text-base font-semibold">Uploading</span>
          <span className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">{active} active</span>
          <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", !open && "-rotate-90")} />
        </button>
        <button
          type="button"
          aria-label="清除上传记录"
          onClick={() => setItems([])}
          className="ml-auto rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {open && (
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.name} className="rounded-xl border border-border/80 bg-background px-3 py-3" data-upload-item={item.name}>
              <div className="flex items-center gap-2">
                {isImageAttachmentName(item.name) ? (
                  <ImageIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate text-sm">{item.name}</span>
                {item.phase === "done" ? (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full border border-emerald-500 text-emerald-600"><Check className="h-3.5 w-3.5" /></span>
                ) : item.phase === "error" ? (
                  <span className="text-xs text-rose-600"><T>{"失败"}</T></span>
                ) : (
                  <span className="text-sm tabular-nums text-muted-foreground">{Math.round(item.percent)}%</span>
                )}
                <button type="button" aria-label={`移除 ${item.name}`} onClick={() => setItems((prev) => prev.filter((entry) => entry.name !== item.name))} className="rounded p-0.5 text-muted-foreground hover:text-foreground">
                  <X className="h-4 w-4" />
                </button>
              </div>
              {item.phase !== "done" && item.phase !== "error" ? (
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.max(2, item.percent)}%` }} />
                </div>
              ) : null}
              {item.error ? <p className="mt-1 text-xs text-rose-600">{item.error}</p> : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
