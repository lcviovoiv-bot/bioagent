"use client";

import { useState } from "react";
import { Check, Cpu, Gauge, Rocket, Workflow } from "lucide-react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ProCycle } from "@/lib/billing/pro-plans";
import {
  upgradeCopyKeys,
  upgradeHref,
  upgradeTrackEvent,
  type UpgradeEntryPoint,
} from "@/components/billing/upgrade-entry";

const PRO_FEATURES = {
  zh: [
    "10倍于免费版的每日使用限额",
    "更多并发会话容量",
    "HPC作业优先访问",
    "随时取消",
  ],
  en: [
    "10x the free daily usage allowance",
    "More concurrent sessions",
    "Priority HPC access",
    "Cancel anytime",
  ],
} as const;

/**
 * Biomni 的升级到 Pro 弹窗复刻（参考图 1）。
 *
 * 版式、字号、间距和按钮网格与抓取到的上游 DOM 一致；配色走本项目的
 * DSH 蓝主题，不重新引入上游的柠檬绿。价格按人民币同额计费：
 * ¥100/月、¥1,000/年（折合 ¥83.34/月，送 2 个月）。
 */
export function ProUpgradeDialog({
  open,
  onOpenChange,
  activeUntil,
  entryPoint = "settings",
  onTrack,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** ISO date when an active Pro term ends; null for Free. */
  activeUntil?: string | null;
  /** Unified upgrade entry point (drives analytics event + `/upgrade?entry=...`). */
  entryPoint?: UpgradeEntryPoint;
  onTrack?: (event: string) => void;
}) {
  const router = useRouter();
  const { locale } = useI18n();
  const en = locale === "en";
  const [cycle, setCycle] = useState<ProCycle>("monthly");
  const active = Boolean(activeUntil);
  const trackEvent = upgradeTrackEvent(entryPoint);
  const copyKeys = upgradeCopyKeys(entryPoint);

  function goToCheckout() {
    onTrack?.(trackEvent);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("bioagent:upgrade-track", {
          detail: { entryPoint, event: trackEvent, cycle },
        }),
      );
    }
    onOpenChange(false);
    router.push(upgradeHref(entryPoint, { cycle }));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] gap-4 p-6 text-sm sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-semibold leading-none tracking-tight">
            <Rocket className="h-4 w-4" aria-hidden="true" />
            {active ? (en ? "Pro subscription" : "Pro 订阅") : en ? "Upgrade to Pro" : "升级到Pro"}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div role="radiogroup" aria-label={en ? "Billing period" : "计费周期"} className="grid grid-cols-2 gap-3">
            <button
              type="button"
              role="radio"
              aria-checked={cycle === "monthly"}
              onClick={() => setCycle("monthly")}
              className={cn(
                "relative rounded-xl border px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                cycle === "monthly"
                  ? "border-primary ring-2 ring-primary bg-primary/5"
                  : "border-border hover:border-foreground/40",
              )}
            >
              <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                <span
                  className={cn(
                    "flex h-4 w-4 items-center justify-center rounded-full border",
                    cycle === "monthly" ? "border-foreground" : "border-muted-foreground/50",
                  )}
                >
                  {cycle === "monthly" && <span className="h-2 w-2 rounded-full bg-foreground" />}
                </span>
                {en ? "Monthly" : "按月"}
              </span>
              <span className="mt-1.5 block text-2xl font-bold">
                ¥100<span className="text-sm font-normal text-muted-foreground">{en ? " /mo" : " /月"}</span>
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{en ? "Billed monthly" : "按月计费"}</span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={cycle === "annual"}
              onClick={() => setCycle("annual")}
              className={cn(
                "relative rounded-xl border px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                cycle === "annual"
                  ? "border-primary ring-2 ring-primary bg-primary/5"
                  : "border-border hover:border-foreground/40",
              )}
            >
              <span className="absolute -top-2.5 right-3 rounded-full border border-border bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">
                {en ? "Best value" : "最超值"}
              </span>
              <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                <span
                  className={cn(
                    "flex h-4 w-4 items-center justify-center rounded-full border",
                    cycle === "annual" ? "border-foreground" : "border-muted-foreground/50",
                  )}
                >
                  {cycle === "annual" && <span className="h-2 w-2 rounded-full bg-foreground" />}
                </span>
                {en ? "Yearly" : "按年"}
              </span>
              <span className="mt-1.5 block text-2xl font-bold">
                ¥83.34<span className="text-sm font-normal text-muted-foreground">{en ? " /mo" : " /月"}</span>
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {en ? "¥1,000/year · 2 months free" : "¥1,000/年 · 免费 2 个月"}
              </span>
            </button>
          </div>

          <div className="space-y-3 text-sm text-foreground/85">
            {PRO_FEATURES[en ? "en" : "zh"].map((feature, index) => {
              const Icon = [Gauge, Workflow, Cpu, Check][index];
              return (
                <div key={feature} className="flex items-start gap-3">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{feature}</span>
                </div>
              );
            })}
          </div>
        </div>

        {active && activeUntil ? (
          <p className="-mt-1 text-xs text-muted-foreground">
            {en ? `Active until ${new Date(activeUntil).toLocaleDateString("en-US")}. Renewing extends from that date.` : `当前有效期至 ${new Date(activeUntil).toLocaleDateString("zh-CN")}，续订从到期日顺延。`}
          </p>
        ) : null}

        {/* 计费口径放在价格旁边：含税、自然月、不结转、可退款，这四条是用户
            在付款前真正会问的问题，不该只写在服务条款里。 */}
        <ul className="space-y-1 text-xs text-muted-foreground">
          {(en
            ? [
                "Prices include tax; the invoice is issued automatically after payment.",
                "A billing month follows the calendar month of purchase, not the signup date.",
                "Unused quota does not roll over to the next month.",
                "Unused days in the current period can be refunded pro rata by contacting support.",
              ]
            : [
                "价格为含税价，付款后自动开具发票。",
                "计费按自然月（或自然年）计算，以购买日期所在月份起算。",
                "当期未用完的额度不结转到下期。",
                "当期未使用天数可按比例退款，联系客服办理。",
              ]
          ).map((line) => (
            <li key={line} className="flex items-start gap-1.5">
              <span aria-hidden="true">·</span>
              <span>{line}</span>
            </li>
          ))}
        </ul>

        <div className="flex flex-col-reverse gap-2 sm:grid sm:w-full sm:grid-cols-[0.7fr_1.25fr_1.55fr] sm:gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="inline-flex h-10 w-full items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent/80"
          >
            {en ? "Cancel" : "取消"}
          </button>
          <button
            type="button"
            data-testid="pro-upgrade-checkout"
            data-upgrade-entry={entryPoint}
            data-upgrade-event={trackEvent}
            data-upgrade-copy-key={copyKeys.action}
            onClick={goToCheckout}
            className="inline-flex h-10 w-full items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/70 sm:col-span-2"
          >
            {active
              ? en ? "Renew Pro" : "续订 Pro"
              : en ? "Add payment method" : "添加付款方式"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
