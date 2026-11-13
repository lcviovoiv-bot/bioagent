"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * 右侧分区（待办 / 结果 / 计算 / 笔记）共用的载入 / 空态 / 错误态。
 *
 * 状态优先级与右侧面板一致：先看是否在请求（loading），再看是否失败
 * （error），最后才按数据条数区分空态与有数据。refresh 失败但本地仍有
 * 上次结果时，调用方保留列表并单独渲染错误条，不把已有内容清空。
 *
 * Empty chrome matches Biomni archive task-page capture:
 * outer center + p-4, inner `text-muted-foreground` stack, img w-24 h-24 mb-3
 * opacity-50, title text-sm, hint text-xs mt-1.
 */
export type PanelPhase = "loading" | "error" | "empty" | "ready";

export function panelViewState({
  loading,
  error,
  count,
}: {
  loading: boolean;
  error?: string | null;
  count: number;
}): PanelPhase {
  if (loading) return "loading";
  if (error) return "error";
  return count > 0 ? "ready" : "empty";
}

export function PanelStateView({
  state,
  title,
  hint,
  detail,
  image,
  imageAlt = "",
  retryLabel,
  retryingLabel,
  retrying = false,
  onRetry,
  className,
}: {
  state: Exclude<PanelPhase, "ready">;
  title: string;
  hint?: string;
  detail?: string | null;
  image?: string;
  imageAlt?: string;
  retryLabel?: string;
  retryingLabel?: string;
  retrying?: boolean;
  onRetry?: () => void;
  className?: string;
}) {
  const isError = state === "error";
  const isEmpty = state === "empty";
  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      aria-busy={state === "loading" ? true : undefined}
      data-panel-state={state}
      className={cn(
        // Archive empty: outer is row flex + center + p-4; inner stack owns flex-col.
        // (flex-col on the outer was shifting empty Todo/Results icons vs capture.)
        isEmpty
          ? "flex flex-1 items-center justify-center p-4 text-center"
          : "flex min-h-0 flex-1 flex-col items-center justify-center gap-1 p-4 text-center",
        className,
      )}
    >
      <div
        className={cn(
          "flex flex-col items-center text-center",
          isEmpty && "text-muted-foreground",
        )}
      >
        {state === "loading" ? (
          <RefreshCw className="mb-1 h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden="true" />
        ) : isError ? (
          <AlertTriangle className="mb-1 h-4 w-4 text-destructive" aria-hidden="true" />
        ) : image ? (
          <img src={image} alt={imageAlt} className="mb-3 h-24 w-24 opacity-50" />
        ) : null}
        <p
          className={cn(
            "text-sm",
            isError ? "text-destructive" : isEmpty ? undefined : "text-foreground",
          )}
        >
          {title}
        </p>
        {hint ? (
          <p className={cn("mt-1 text-xs", !isEmpty && "text-muted-foreground/70")}>{hint}</p>
        ) : null}
        {isError && detail ? (
          <p className="font-mono text-[10px] text-muted-foreground/60">{detail}</p>
        ) : null}
        {isError && onRetry && retryLabel ? (
          <button
            type="button"
            data-panel-retry="true"
            onClick={onRetry}
            disabled={retrying}
            aria-busy={retrying || undefined}
            className="mt-2 inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={cn("h-3 w-3", retrying && "animate-spin")} aria-hidden="true" />
            {retrying ? retryingLabel ?? retryLabel : retryLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
