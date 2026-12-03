"use client";

/**
 * A08 — 听写覆盖层（composer 上方绝对定位，双槽位渲染）
 *
 * 为什么不直接改 textarea.value：
 *  - 中文 IME 组合串在 `value` 被程序改写时会被打断，用户正在拼音的候选会被吞；
 *  - 程序化改写成对后浏览器撤销栈会把"一句话"拆成几十步。
 * 上游的做法是**盖一层**：`draft.before + committed + partial + draft.after`，
 * 光标（1px 竖线）独立渲染在 `committed` 之后，定稿后才一次性提交。
 *
 * 该组件是纯渲染：不持有状态、不订阅麦克风，接收 `composeOverlay()` 的结果。
 */
import type { OverlayModel } from "./dictation";

export type DictationOverlayProps = {
  model: OverlayModel;
  /** `listening` 时光标呼吸；`transcribing` 时静止，提示"正在收尾"。 */
  listening: boolean;
  /** 0..1 的 5 分钟进度，用于底部细条。 */
  progress?: number;
  className?: string;
};

export function DictationOverlay({ model, listening, progress = 0, className }: DictationOverlayProps) {
  const clamped = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  return (
    <div
      data-testid="chat-composer-dictation-overlay"
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-md bg-background px-3 py-2 text-sm leading-6 ${className ?? ""}`}
    >
      <span data-testid="dictation-draft-before">{model.before}</span>
      <span data-testid="dictation-committed">{model.committed}</span>
      <span data-testid="dictation-partial" className="dictation-pending-text text-muted-foreground">
        {model.partial}
      </span>
      <span
        data-testid="dictation-caret"
        className={`dictation-caret ml-px inline-block w-px self-stretch bg-foreground align-middle ${listening ? "animate-pulse" : "opacity-40"}`}
        style={{ height: "1.1em" }}
      />
      <span data-testid="dictation-draft-after">{model.after}</span>
      <span
        data-testid="dictation-progress"
        className="absolute inset-x-0 bottom-0 h-0.5 bg-primary/60 transition-[width] duration-150"
        style={{ width: `${clamped * 100}%` }}
      />
    </div>
  );
}
