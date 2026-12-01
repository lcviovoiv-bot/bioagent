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
import { DictationOverlay } from "./DictationOverlay";
import { MAX_DURATION_MS, materializeOverlay } from "./dictation";
import { useDictation } from "./useDictation";

export type DictationComposerLayerProps = {
  draft: string;
  caret: number;
  onCommit: (text: string, caret: number) => void;
  deviceId?: string;
  disabled?: boolean;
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
  className,
}: DictationComposerLayerProps) {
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

  const listening = dictation.state.status === "listening";
  const busy = dictation.state.status !== "idle";

  return (
    <>
      {(busy || dictation.model.committed.length > 0 || dictation.model.partial.length > 0) && (
        <DictationOverlay model={dictation.model} listening={listening} progress={dictation.progress} />
      )}
      <button
        type="button"
        data-testid="dictation-mic-button"
        aria-pressed={listening}
        aria-label={listening ? "停止语音听写" : "开始语音听写"}
        disabled={disabled}
        onClick={handleClick}
        className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs transition-colors ${listening ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-muted"} ${className ?? ""}`}
      >
        <span aria-hidden="true">{listening ? "■" : "🎙"}</span>
        <span>
          {dictation.state.status === "starting" && "连接中"}
          {listening && `${formatRemaining(dictation.state.elapsedMs)} / 停止`}
          {dictation.state.status === "transcribing" && "收尾中"}
          {dictation.state.status === "idle" && "语音输入"}
        </span>
        {dictation.state.stopReason === "time_limit" && (
          <span data-testid="dictation-time-limit" className="text-[10px] text-amber-600">
            已达 5 分钟上限
          </span>
        )}
      </button>
      {dictation.state.error && (
        <span data-testid="dictation-error" className="ml-2 text-[11px] text-destructive">
          {dictation.state.error === "dictation_unconfigured" ? "语音服务未配置" : "听写失败，请重试"}
        </span>
      )}
    </>
  );
}
