"use client";

import { Network } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { writeSwarmPreference } from "@/lib/agent/swarm/pref";
import { notifySwarmPreferenceChange, useSwarmPreference } from "@/lib/hooks/use-swarm-preference";

/**
 * Swarm 开关。
 *
 * 这是**偏好**，不是权限：真正的闸在服务端（`gate.ts`），关闭时四条写路径都 403。
 * 所以这里即使被绕过、被手工改成开启，也换不来一次未授权的花费。
 *
 * 默认 off（合同 R2/§九：必须用户显式开启，不做自动选择）。读写走独立 cookie
 * `bioagent.agent_swarm`，与 `subAgents` 无关。
 *
 * 挂载位置：本工程没有上游那种 Run options 菜单，开关接在 composer 工具栏左组、
 * `<ComposerAddMenu />` 之后（`shell.tsx` 约 1037 行）；若要挪进设置页，接在
 * PersonalizationPanel 的通用子智能体一行之后即可。
 */
export function SwarmToggle({ className }: { className?: string }) {
  const { t } = useI18n();
  const enabled = useSwarmPreference();

  const toggle = () => {
    writeSwarmPreference(!enabled);
    notifySwarmPreferenceChange();
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={t("swarm.toggle")}
      title={t("swarm.toggle")}
      data-testid="swarm-toggle"
      data-enabled={enabled}
      onClick={toggle}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors",
        enabled
          ? "border-primary/50 bg-accent text-foreground"
          : "border-border text-muted-foreground hover:text-foreground",
        className,
      )}
    >
      <Network className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{t("swarm.toggle")}</span>
      <span
        className={cn(
          "ml-0.5 h-1.5 w-1.5 shrink-0 rounded-full",
          enabled ? "bg-primary" : "bg-muted-foreground/40",
        )}
        aria-hidden="true"
      />
    </button>
  );
}
