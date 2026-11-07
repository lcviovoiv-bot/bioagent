"use client";

import { useI18n } from "@/lib/i18n";
import {
  SUBSCRIPTION_POLICY,
  annualMonthlyEquivalentFen,
  formatCnyFen,
} from "@/lib/billing/subscription-policy";
import { cn } from "@/lib/utils";

export type BillingCycle = "monthly" | "annual";

/**
 * Billing plan cards captured from the reference workspace Team flow:
 * a monthly and an annual radio card, the annual one carrying a "best value"
 * badge and a per-month equivalent. Prices are display-only; Pro checkout and
 * the Stripe portal are deliberately not replicated.
 */
export function PlanCards({
  value,
  onChange,
  idPrefix = "billing-plan",
  className,
}: {
  value: BillingCycle;
  onChange: (next: BillingCycle) => void;
  idPrefix?: string;
  className?: string;
}) {
  const { t } = useI18n();
  const pro = SUBSCRIPTION_POLICY.plans.pro;
  const monthly = formatCnyFen(pro.monthlyPriceFen);
  const annualMonthly = formatCnyFen(annualMonthlyEquivalentFen(pro.annualPriceFen));
  const annualTotal = `¥${(pro.annualPriceFen / 100).toLocaleString("en-US")}`;
  const academic = formatCnyFen(pro.academicMonthlyPriceFen);

  const options: Array<{
    cycle: BillingCycle;
    label: string;
    price: string;
    caption: string;
    badge?: string;
  }> = [
    {
      cycle: "monthly",
      label: t("settings.monthly"),
      price: monthly,
      caption: t("settings.billedMonthly"),
    },
    {
      cycle: "annual",
      label: t("settings.annual"),
      price: annualMonthly,
      caption: t("settings.billedAnnually"),
      badge: t("settings.bestValue"),
    },
  ];

  return (
    <div className={cn("space-y-2", className)}>
      <div role="radiogroup" aria-label={t("team.billing")} className="grid gap-3 sm:grid-cols-2">
        {options.map((option) => {
          const selected = value === option.cycle;
          const inputId = `${idPrefix}-${option.cycle}`;
          return (
            <div key={option.cycle} className="relative">
              {option.badge && (
                <span className="absolute -top-2 right-3 z-10 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground shadow-sm">
                  {option.badge}
                </span>
              )}
              <label
                htmlFor={inputId}
                className={cn(
                  "flex h-full cursor-pointer flex-col gap-2 rounded-lg border bg-card p-4 text-left transition-colors",
                  selected ? "border-primary ring-1 ring-primary/40" : "border-border/70 hover:border-border",
                )}
              >
                <input
                  id={inputId}
                  type="radio"
                  name={idPrefix}
                  value={option.cycle}
                  checked={selected}
                  onChange={() => onChange(option.cycle)}
                  className="sr-only"
                />
                <span className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border",
                      selected ? "border-primary" : "border-muted-foreground/50",
                    )}
                  >
                    {selected && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
                  </span>
                  {option.label}
                </span>
                <span className="flex items-baseline gap-1">
                  <span className="text-2xl font-semibold tabular-nums">{option.price}</span>
                  <span className="text-sm text-muted-foreground">{t("settings.perSeatMonth")}</span>
                </span>
                <span className="text-xs text-muted-foreground">{option.caption}</span>
                {option.cycle === "annual" && (
                  <span className="text-xs text-muted-foreground">
                    {t("settings.annualTotal", { price: annualTotal })}
                  </span>
                )}
              </label>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("settings.academicSeat", { price: academic })}
      </p>
    </div>
  );
}
