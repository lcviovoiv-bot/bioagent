"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { describeError } from "@/lib/agent/error-registry";
import { clearQuotaGate, useQuotaGate } from "@/lib/hooks/use-quota-gate";
import {
  upgradeCopyKeys,
  upgradeIntent,
  type UpgradeEntryPoint,
} from "@/components/billing/upgrade-entry";

/**
 * The visible half of the quota gate: one banner that says why sending stopped,
 * how long until the allowance is back, and what to do about it.
 *
 * `role="status"` + `aria-live="polite"` because this appears asynchronously and
 * must be announced without stealing focus from whatever the user was typing.
 * The countdown is derived from `resetAt` (server time, epoch ms) on a 1s timer,
 * so a tab left open overnight shows the right number instead of a frozen one.
 */

type Locale = "zh" | "en";

/** `mm:ss`, minutes allowed to exceed 60 (a daily window is `1440:00`). */
export function formatQuotaCountdown(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function quotaUpgradeEntryPoint(reason: string | null | undefined): UpgradeEntryPoint {
  if (typeof reason === "string" && reason.toLowerCase().includes("concurren")) {
    return "concurrency_limit";
  }
  return "daily_quota";
}

export function QuotaBanner({
  locale = "zh",
  className,
  onUpgrade,
}: {
  locale?: Locale;
  className?: string;
  onUpgrade?: (entryPoint: UpgradeEntryPoint) => void;
}) {
  const en = locale === "en";
  const { blocked, reason, resetAt, remaining, reload } = useQuotaGate();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!blocked || resetAt === null) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [blocked, resetAt]);

  const left = resetAt === null ? null : Math.max(0, resetAt - now);

  // The moment the window closes, open the gate — a countdown that reaches
  // 00:00 while sending stays disabled is worse than no countdown at all.
  useEffect(() => {
    if (blocked && left === 0) clearQuotaGate();
  }, [blocked, left]);

  if (!blocked) return null;
  const described = describeError(reason);
  const entryPoint = quotaUpgradeEntryPoint(reason);
  const intent = upgradeIntent(entryPoint);
  const copyKeys = upgradeCopyKeys(entryPoint);

  return (
    <div
      role="status"
      aria-live="polite"
      data-quota-banner="true"
      data-upgrade-entry={intent.entryPoint}
      data-upgrade-copy-key={copyKeys.title}
      className={cn(
        "flex flex-wrap items-start gap-x-3 gap-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-foreground",
        className,
      )}
    >
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium text-amber-800 dark:text-amber-200">
          {en
            ? "Sending is paused — free daily allowance (40 credits/day) used up"
            : "免费每日额度（40 积分/天）已用尽，暂时无法发送"}
        </p>
        <p className="text-xs text-muted-foreground">{described.copyZh}</p>
        <p className="text-xs text-muted-foreground">
          {remaining !== null ? (
            <span className="mr-2 tabular-nums">
              {en ? `Remaining: ${remaining}` : `剩余额度：${remaining}`}
            </span>
          ) : null}
          {left !== null ? (
            <span data-quota-reset="true" className="tabular-nums">
              {en ? `Resets in ${formatQuotaCountdown(left)}` : `恢复倒计时 ${formatQuotaCountdown(left)}`}
            </span>
          ) : (
            <span>{en ? "Upgrade to Pro or top up to continue." : "升级 Pro 或充值后可继续使用。"}</span>
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {onUpgrade ? (
          <button
            type="button"
            data-testid="quota-upgrade-button"
            data-upgrade-entry={intent.entryPoint}
            data-upgrade-event={intent.event}
            onClick={() => onUpgrade(intent.entryPoint)}
            className="shrink-0 rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {en ? "Upgrade to Pro" : "升级到 Pro"}
          </button>
        ) : (
          <a
            href={intent.href}
            data-testid="quota-upgrade-link"
            data-upgrade-entry={intent.entryPoint}
            data-upgrade-event={intent.event}
            className="shrink-0 rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {en ? "Upgrade to Pro" : "升级到 Pro"}
          </a>
        )}
        <button
          type="button"
          onClick={reload}
          className="shrink-0 rounded border border-border px-2 py-1 text-xs transition-colors hover:bg-muted/50"
        >
          {en ? "I topped up — recheck" : "已充值，重新检查"}
        </button>
      </div>
    </div>
  );
}
