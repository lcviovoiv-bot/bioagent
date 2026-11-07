"use client";

import { type FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CreditCard, Tag, UserPlus } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { PlanCards, type BillingCycle } from "./plan-cards";
import { inputCls, outlineBtnCls, primaryBtnCls } from "./settings-ui";

/**
 * Replica of the captured workspace "Create Team" page: team details on the
 * left, plan cards under Billing, "What's included" on the right. The captured
 * page ends at "Continue to payment"; this product has no checkout (Pro is not
 * open and the Stripe portal is not replicated), so the primary action creates
 * the team through /api/organizations and charges nothing.
 */
export function CreateTeamView() {
  const { t } = useI18n();
  const router = useRouter();
  const [name, setName] = useState("");
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const [couponOpen, setCouponOpen] = useState(false);
  const [coupon, setCoupon] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t("team.nameRequired"));
      return;
    }
    if (trimmed.length < 2 || trimmed.length > 80) {
      setError(t("team.nameInvalid"));
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/organizations", {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (response.status === 401) throw new Error(t("team.loginRequired"));
      if (response.status === 400) throw new Error(t("team.nameInvalid"));
      if (!response.ok) throw new Error(t("team.createFailed"));
      const body = (await response.json().catch(() => ({}))) as { organization?: { id?: unknown } };
      const createdId = typeof body.organization?.id === "string" ? body.organization.id : "";
      router.push(createdId ? `/workbench/settings/team?created=${encodeURIComponent(createdId)}` : "/workbench/settings/team");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("team.createFailed"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="container mx-auto max-w-6xl px-4 py-10">
        <div className="mb-8">
          <Link
            href="/workbench/settings/team"
            aria-label={t("common.cancel")}
            className="mb-3 inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <h1 className="font-serif text-3xl font-semibold tracking-tight">{t("team.createTitle")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("team.createSubtitle")}</p>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <form
            onSubmit={(event) => void submit(event)}
            className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm"
          >
            <h2 className="text-lg font-semibold">{t("team.detailsTitle")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("team.detailsDesc")}</p>

            <div className="mt-6 space-y-2">
              <label htmlFor="create-team-name" className="text-sm font-medium">{t("team.name")}</label>
              <input
                id="create-team-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
                autoFocus
                placeholder={t("team.namePlaceholder")}
                className={inputCls}
              />
            </div>

            <div className="mt-6 space-y-2">
              <p className="text-sm font-medium">{t("team.billing")}</p>
              <PlanCards value={cycle} onChange={setCycle} idPrefix="create-team-plan" />
              <p className="text-xs text-muted-foreground">{t("team.notCharged")}</p>
            </div>

            <div className="mt-4">
              <button
                type="button"
                onClick={() => setCouponOpen((open) => !open)}
                className="flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                <Tag className="h-3.5 w-3.5" />
                {t("settings.coupon")}
              </button>
              {couponOpen && (
                <div className="mt-2 flex items-center gap-2">
                  <input
                    value={coupon}
                    onChange={(event) => setCoupon(event.target.value)}
                    aria-label={t("settings.coupon")}
                    className={cn(inputCls, "h-9 flex-1")}
                  />
                  <button type="button" disabled className={cn(primaryBtnCls, "px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-60")}>
                    {t("common.confirm")}
                  </button>
                </div>
              )}
            </div>

            {error && (
              <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={submitting}
                className={cn(primaryBtnCls, submitting && "cursor-not-allowed opacity-60")}
              >
                {submitting ? t("team.creating") : t("team.createSubmit")}
              </button>
              <Link href="/workbench/settings/team" className={outlineBtnCls}>
                {t("common.cancel")}
              </Link>
            </div>
          </form>

          <aside className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
            <h2 className="text-lg font-semibold">{t("team.included")}</h2>
            <ul className="mt-5 space-y-5 text-sm">
              <li className="flex gap-3">
                <CreditCard className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <span>
                  <span className="block font-medium">{t("team.includedSeat")}</span>
                  <span className="text-muted-foreground">{t("team.includedSeatDesc")}</span>
                </span>
              </li>
              <li className="flex gap-3">
                <CreditCard className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <span>
                  <span className="block font-medium">{t("team.includedAcademic")}</span>
                  <span className="text-muted-foreground">{t("team.includedAcademicDesc")}</span>
                </span>
              </li>
              <li className="flex gap-3">
                <UserPlus className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <span>
                  <span className="block font-medium">{t("team.includedInvite")}</span>
                  <span className="text-muted-foreground">{t("team.includedInviteDesc")}</span>
                </span>
              </li>
            </ul>
            <p className="mt-6 border-t border-border/40 pt-4 text-xs text-muted-foreground">
              {t("team.notCharged")}
            </p>
          </aside>
        </div>
      </div>
    </div>
  );
}
