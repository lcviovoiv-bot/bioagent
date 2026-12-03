"use client";

/**
 * Swarm 开关（run-options 菜单项）。对齐 INV-02 §1 E1-9 / §4 第 10 条。
 *
 * 四个必须逐条落地的行为：
 *
 * 1. `data-testid="run-options-swarm"`（E1-9 的原始属性值，逐字）。
 * 2. **本任务已在跑 swarm 时锁死**：`swarmTask === true` → `disabled` + 提示文案
 *    `swarmModeActiveTooltip`。锁死的理由不是"怕用户点错"，而是切换会改变这一轮
 *    会话的语义（成员会话已经挂在树上了），后端也不接受中途改。
 * 3. **免费档闸门**：`pricingTier === "free" && !enterpriseDeployment` 时点击
 *    **不改状态**，只发埋点 `track("swarm_mode")` 并请求打开升级弹窗
 *    （`entryPoint: "swarm_mode"`）。不改状态是关键——把开关点亮再弹窗，用户会以为
 *    自己已经开了。
 * 4. **首次曝光**：打开过一次（或点过被拦的开关）就写
 *    `localStorage["swarm-mode-tried"] = "true"`，然后尽力
 *    `PATCH /api/users/me/preferences {swarm_mode_tried: true}`；该路由本轮不存在，
 *    失败静默（`pref.ts` 里写了为什么不能弹错误）。
 *
 * **闸门判断不在这里**：四条行为的判定全部来自 `gate-client.ts` 的
 * `useSwarmGate`（唯一权威实现），本组件只负责画。
 * 这个组件也**不做权限判定**：真正的闸在服务端（`gate.ts` 的 403 `swarm_disabled`）。
 */
import { Network } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { useSwarmGate } from "@/lib/agent/swarm/gate-client";
import { SWARM_TRACK_EVENT, SWARM_UPGRADE_ENTRY_POINT, swarmCopy } from "@/lib/agent/swarm/swarm-copy";

export interface SwarmToggleProps {
  /** 当前是否开启；传入时受控，省略时回落到组件内部状态（默认关闭）。 */
  swarm?: boolean;
  onSwarmChange?: (next: boolean) => void;
  /** 本任务已经是 swarm（运行中/已批准）。此时开关锁死，E1-9。 */
  swarmTask?: boolean;
  /** 套餐档位；`"free"` 时走升级闸门（E1-9）。 */
  pricingTier?: string | null;
  /** 企业部署（自托管）不受免费档闸门约束（E1-9 的 `!enterpriseDeployment`）。 */
  enterpriseDeployment?: boolean;
  /** 外部禁用（例如旗标关闭时整个控件不可用）。 */
  disabled?: boolean;
  /** 埋点注入点：`track("swarm_mode")`。 */
  onTrack?: (event: typeof SWARM_TRACK_EVENT) => void;
  /** 打开升级弹窗；`entryPoint` 固定为 `swarm_mode`（E1-9）。 */
  onRequestUpgrade?: (input: { entryPoint: typeof SWARM_UPGRADE_ENTRY_POINT }) => void;
  className?: string;
}

export function SwarmToggle({
  swarm,
  onSwarmChange,
  swarmTask = false,
  pricingTier = null,
  enterpriseDeployment = false,
  disabled = false,
  onTrack,
  onRequestUpgrade,
  className,
}: SwarmToggleProps = {}) {
  const { locale } = useI18n();
  const gate = useSwarmGate({
    swarm,
    onSwarmChange,
    swarmTask,
    pricingTier,
    enterpriseDeployment,
    disabled,
    onTrack,
    onRequestUpgrade,
  });
  const { enabled, locked, gatedByPlan } = gate;
  // 只有"免费档且当前是关"才显示"升级后可用"；已开的开关要能直接关掉。
  const showUnlock = gatedByPlan && !enabled;

  const tooltip = locked && swarmTask ? swarmCopy("swarmModeActiveTooltip", locale) : swarmCopy("swarmModeDescription", locale);

  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-disabled={locked}
      aria-label={swarmCopy("swarmMode", locale)}
      title={tooltip}
      data-testid="run-options-swarm"
      data-enabled={enabled}
      data-locked={locked}
      data-gated={showUnlock}
      data-pricing-tier={pricingTier ?? ""}
      disabled={locked}
      onClick={() => gate.activate()}
      className={cn(
        "inline-flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] transition-colors",
        locked ? "cursor-not-allowed opacity-60" : "hover:bg-accent",
        enabled ? "text-foreground" : "text-muted-foreground",
        className,
      )}
    >
      <Network className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{swarmCopy("swarmMode", locale)}</span>
      <span className="rounded border border-border px-1 text-[10px] uppercase tracking-wide text-muted-foreground">
        {swarmCopy("swarmModeBeta", locale)}
      </span>
      <span className="ml-auto flex items-center gap-1.5">
        {showUnlock ? (
          <span className="text-[10px] text-muted-foreground">{swarmCopy("swarmModeUnlock", locale)}</span>
        ) : null}
        <span
          className={cn(
            "h-1.5 w-1.5 shrink-0 rounded-full",
            enabled ? "bg-primary" : "bg-muted-foreground/40",
          )}
          aria-hidden="true"
        />
      </span>
    </button>
  );
}
