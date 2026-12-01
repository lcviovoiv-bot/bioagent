"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { readLocal, writeLocal } from "@/lib/safe-storage";
import { readSwarmModeTried, recordSwarmModeTried } from "@/lib/agent/swarm/pref";
import { SWARM_TRACK_EVENT, SWARM_UPGRADE_ENTRY_POINT, swarmCopy } from "@/lib/agent/swarm/swarm-copy";
import type { UpgradeEntryPoint } from "@/components/billing/upgrade-entry";

export const AUTO_MODE_STORAGE_KEY = "bioagent:auto-mode";

export function readStoredAutoMode(): boolean {
  return readLocal(AUTO_MODE_STORAGE_KEY) === "true";
}

export function writeStoredAutoMode(next: boolean): void {
  writeLocal(AUTO_MODE_STORAGE_KEY, next ? "true" : "false");
}

export type ComposerRunOptionsMenuProps = {
  /** Build feature `enableAutoMode` (default true). */
  enableAutoMode?: boolean;
  /** Controlled Auto mode state; falls back to persisted local preference when omitted. */
  autoMode?: boolean;
  onAutoModeChange?: (next: boolean) => void;
  /** Runtime `agent-swarm` entitlement flag. When false (or free-gated), Swarm shows Unlock. */
  agentSwarmEnabled?: boolean;
  /** Controlled Swarm toggle state when unlocked; falls back to local state when omitted. */
  swarmEnabled?: boolean;
  onSwarmChange?: (next: boolean) => void;
  /** True when the current task is already running in swarm mode (switch locked on). */
  swarmTask?: boolean;
  /** User pricing tier (`free` / `pro` / `team` / null). */
  pricingTier?: string | null;
  enterpriseDeployment?: boolean;
  /** Direction the floating popover opens (`down` on landing, `up` on bottom-docked composer). */
  side?: "up" | "down";
  disabled?: boolean;
  /** Optional initial open state (handy for tests). */
  defaultOpen?: boolean;
  onRequestUpgrade?: (entryPoint: UpgradeEntryPoint) => void;
  onNavigate?: (href: string) => void;
  onTrack?: (event: typeof SWARM_TRACK_EVENT) => void;
  className?: string;
};

/**
 * Composer left-cluster run options button (`SlidersHorizontal`) and floating popover
 * containing the Auto switch and Swarm Beta / Unlock / Toggle row.
 */
export function ComposerRunOptionsMenu({
  enableAutoMode = true,
  autoMode,
  onAutoModeChange,
  agentSwarmEnabled = false,
  swarmEnabled,
  onSwarmChange,
  swarmTask = false,
  pricingTier = null,
  enterpriseDeployment = false,
  side = "down",
  disabled = false,
  defaultOpen = false,
  onRequestUpgrade,
  onNavigate,
  onTrack,
  className,
}: ComposerRunOptionsMenuProps) {
  const { locale } = useI18n();
  const router = useRouter();
  const english = locale === "en";
  const [open, setOpen] = useState(defaultOpen);
  const [internalAuto, setInternalAuto] = useState<boolean>(() => readStoredAutoMode());
  const [internalSwarm, setInternalSwarm] = useState<boolean>(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triedRef = useRef(false);

  const resolvedAuto = autoMode !== undefined ? autoMode : internalAuto;
  const resolvedSwarm = swarmEnabled !== undefined ? swarmEnabled : internalSwarm;
  const gatedByPlan = pricingTier === "free" && !enterpriseDeployment;
  const canUseSwarm = Boolean(agentSwarmEnabled) && !gatedByPlan;
  const swarmLockedByEntitlement = !canUseSwarm && !swarmTask;
  const hasActiveOption = (enableAutoMode && resolvedAuto) || swarmTask || (canUseSwarm && resolvedSwarm);

  useEffect(() => {
    if (!open) return;
    if (!triedRef.current) {
      triedRef.current = true;
      if (!readSwarmModeTried()) {
        void recordSwarmModeTried();
      }
    }
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleToggleAuto = () => {
    if (disabled) return;
    const next = !resolvedAuto;
    if (autoMode === undefined) setInternalAuto(next);
    writeStoredAutoMode(next);
    onAutoModeChange?.(next);
  };

  const handleToggleSwarm = () => {
    if (disabled || swarmTask) return;
    const next = !resolvedSwarm;
    if (swarmEnabled === undefined) setInternalSwarm(next);
    onSwarmChange?.(next);
    void recordSwarmModeTried();
  };

  const handleUnlockSwarm = () => {
    onTrack?.(SWARM_TRACK_EVENT);
    void recordSwarmModeTried();
    setOpen(false);
    if (onRequestUpgrade) {
      onRequestUpgrade(SWARM_UPGRADE_ENTRY_POINT);
      return;
    }
    if (onNavigate) {
      onNavigate("/pricing");
      return;
    }
    router.push("/pricing");
  };

  return (
    <div ref={rootRef} className={cn("relative shrink-0", className)}>
      <button
        type="button"
        data-testid="composer-run-options-trigger"
        aria-label={english ? "Run options" : "运行选项"}
        aria-haspopup="dialog"
        aria-expanded={open && !disabled}
        data-open={open && !disabled ? "true" : "false"}
        data-auto-active={enableAutoMode && resolvedAuto ? "true" : "false"}
        data-swarm-active={swarmTask || (canUseSwarm && resolvedSwarm) ? "true" : "false"}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "relative inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50",
          open && !disabled && "bg-muted text-foreground",
        )}
      >
        <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        {hasActiveOption ? (
          <span
            aria-hidden="true"
            data-testid="composer-run-options-active-dot"
            className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary"
          />
        ) : null}
      </button>

      {open && !disabled ? (
        <div
          role="dialog"
          aria-label={english ? "Run options" : "运行选项"}
          data-testid="composer-run-options-popover"
          data-side={side}
          className={cn(
            "absolute left-0 z-50 w-[336px] max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-lg",
            side === "up" ? "bottom-full mb-2" : "top-full mt-2",
          )}
        >
          {enableAutoMode ? (
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-semibold leading-5 text-foreground">
                  {english ? "Auto" : "自动"}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {english
                    ? "Auto-answer clarifications and approve plan reviews."
                    : "自动回答澄清问题并批准计划审核。"}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                data-testid="run-options-auto"
                aria-checked={resolvedAuto}
                aria-label={english ? "Auto" : "自动"}
                disabled={disabled}
                onClick={handleToggleAuto}
                className={cn(
                  "relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                  resolvedAuto ? "bg-primary" : "bg-muted-foreground/25 dark:bg-muted",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none block h-5 w-5 rounded-full bg-background shadow-sm transition-transform",
                    resolvedAuto ? "translate-x-5" : "translate-x-0.5",
                  )}
                />
              </button>
            </div>
          ) : null}

          <div className={cn("flex items-start justify-between gap-4", enableAutoMode && "mt-4")}>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold leading-5 text-foreground">
                  {english ? "Swarm" : "集群"}
                </span>
                <span className="inline-flex items-center rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium leading-none text-muted-foreground">
                  {english ? "Beta" : "测试版"}
                </span>
                {swarmLockedByEntitlement ? (
                  <Lock
                    className="h-3.5 w-3.5 shrink-0 text-primary"
                    aria-hidden="true"
                    data-testid="run-options-swarm-lock"
                  />
                ) : null}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {english
                  ? "Run hundreds of agents in parallel for complex tasks. Uses more credits."
                  : "可并行运行数百个智能体，应对复杂任务。会消耗更多积分。"}
              </p>
            </div>

            {swarmLockedByEntitlement ? (
              <button
                type="button"
                data-testid="run-options-swarm"
                data-gated="true"
                data-locked="false"
                onClick={handleUnlockSwarm}
                className="mt-0.5 shrink-0 cursor-pointer text-xs font-medium text-primary underline decoration-primary/70 underline-offset-4 transition-colors hover:text-primary/80"
              >
                {english ? "Unlock" : "解锁"}
              </button>
            ) : (
              <button
                type="button"
                role="switch"
                data-testid="run-options-swarm"
                data-enabled={String(swarmTask || resolvedSwarm)}
                data-locked={String(Boolean(disabled || swarmTask))}
                data-gated="false"
                aria-checked={swarmTask || resolvedSwarm}
                aria-disabled={disabled || swarmTask}
                aria-label={english ? "Swarm" : "集群"}
                title={swarmTask ? swarmCopy("swarmModeActiveTooltip", locale) : undefined}
                disabled={disabled || swarmTask}
                onClick={handleToggleSwarm}
                className={cn(
                  "relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                  swarmTask || resolvedSwarm ? "bg-primary" : "bg-muted-foreground/25 dark:bg-muted",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none block h-5 w-5 rounded-full bg-background shadow-sm transition-transform",
                    swarmTask || resolvedSwarm ? "translate-x-5" : "translate-x-0.5",
                  )}
                />
              </button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default ComposerRunOptionsMenu;
