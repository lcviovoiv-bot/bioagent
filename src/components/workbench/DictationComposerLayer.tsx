"use client";

/**
 * A08 — 麦克风按钮 + 覆盖层（composer 侧唯一入口）
 *
 * 使用方式：把 `<DictationComposerLayer/>` 放在 composer 容器里（容器需 `relative`），
 * 覆盖层自己 `absolute inset-0`，按钮自己排布；composer 的 textarea 保持原样不动。
 *
 * 定稿契约：覆层关闭时回调 `onCommit(text, caret)`，由 composer 用一次
 * `setValue` + `setSelectionRange` 提交——**一次**写入，撤销栈只有一步。
 */
import { useCallback } from "react";
import { Loader2, Mic, Square } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { DictationOverlay } from "./DictationOverlay";
import { MAX_DURATION_MS, materializeOverlay } from "./dictation";
import { useDictation } from "./useDictation";

export type DictationComposerLayerProps = {
  draft: string;
  caret: number;
  onCommit: (text: string, caret: number) => void;
  deviceId?: string;
  disabled?: boolean;
  /** Compact icon-only trigger (default) matching composer right cluster, or legacy pill. */
  variant?: "icon" | "pill";
  className?: string;
};

function formatRemaining(elapsedMs: number): string {
  const remaining = Math.max(0, MAX_DURATION_MS - elapsedMs);
  const seconds = Math.ceil(remaining / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function DictationComposerLayer({
  draft,
  caret,
  onCommit,
  deviceId,
  disabled,
  variant = "icon",
  className,
}: DictationComposerLayerProps) {
  const { locale } = useI18n();
  const english = locale === "en";
  const dictation = useDictation({ draft, caret, deviceId });

  const commitIfAny = useCallback(() => {
    const model = materializeOverlay(dictation.model);
    if (model.text !== draft) onCommit(model.text, model.caret);
  }, [dictation.model, draft, onCommit]);

  const handleClick = useCallback(async () => {
    if (dictation.state.status === "idle") {
      await dictation.start();
      return;
    }
    dictation.stop();
    // stop() 后 300ms 收尾，覆盖层会保持展示到 finished；提交放在 reset 之前。
    setTimeout(() => {
      commitIfAny();
      dictation.reset();
    }, 360);
  }, [commitIfAny, dictation]);

  const status = dictation.state.status;
  const listening = status === "listening";
  const busy = status !== "idle";
  const idleLabel = english ? "Voice input" : "语音输入";
  const stopLabel = english ? "Stop voice input" : "停止语音听写";

  return (
    <>
      {(busy || dictation.model.committed.length > 0 || dictation.model.partial.length > 0) && (
        <DictationOverlay model={dictation.model} listening={listening} progress={dictation.progress} />
      )}
      <span className="relative inline-flex shrink-0 items-center">
        <button
          type="button"
          data-testid="dictation-mic-button"
          data-variant={variant}
          data-status={status}
          aria-pressed={listening}
          aria-label={listening ? stopLabel : idleLabel}
          title={listening ? stopLabel : idleLabel}
          disabled={disabled}
          onClick={handleClick}
          className={cn(
            "inline-flex items-center justify-center transition-colors disabled:pointer-events-none disabled:opacity-40",
            variant === "icon"
              ? busy
                ? listening
                  ? "h-8 gap-1.5 rounded-full bg-red-500/12 px-2.5 text-xs font-medium text-red-600 hover:bg-red-500/20 dark:bg-red-500/20 dark:text-red-400"
                  : "h-8 w-8 rounded-full bg-muted text-foreground"
                : "h-8 w-8 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              : cn(
                  "h-8 gap-1.5 rounded-md px-2 text-xs",
                  listening ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-muted",
                ),
            className,
          )}
        >
          {status === "starting" || status === "transcribing" ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : listening ? (
            <>
              <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" aria-hidden="true" />
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            </>
          ) : (
            <Mic className="h-4 w-4" aria-hidden="true" />
          )}

          {variant === "icon" ? (
            listening ? (
              <span className="font-mono text-[11px] tabular-nums">
                {formatRemaining(dictation.state.elapsedMs)}
              </span>
            ) : null
          ) : (
            <span>
              {status === "starting" && (english ? "Connecting" : "连接中")}
              {listening && `${formatRemaining(dictation.state.elapsedMs)} / ${english ? "Stop" : "停止"}`}
              {status === "transcribing" && (english ? "Finishing" : "收尾中")}
              {status === "idle" && idleLabel}
            </span>
          )}
        </button>

        {dictation.state.stopReason === "time_limit" && (
          <span
            data-testid="dictation-time-limit"
            className="pointer-events-none absolute bottom-full right-0 mb-1.5 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-0.5 text-[10px] text-amber-600 shadow-sm"
          >
            {english ? "Reached 5 min limit" : "已达 5 分钟上限"}
          </span>
        )}
        {dictation.state.error && (
          <span
            data-testid="dictation-error"
            className="pointer-events-none absolute bottom-full right-0 mb-1.5 whitespace-nowrap rounded-md border border-destructive/30 bg-popover px-2 py-0.5 text-[11px] text-destructive shadow-sm"
          >
            {dictation.state.error === "dictation_unconfigured"
              ? english
                ? "Voice service not configured"
                : "语音服务未配置"
              : english
                ? "Dictation failed, please retry"
                : "听写失败，请重试"}
          </span>
        )}
      </span>
    </>
  );
}
