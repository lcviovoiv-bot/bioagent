"use client";

/**
 * Enterprise deployment banners (B6-5): upload notice, onboarding notice and
 * the tenant signal-source label.
 *
 * Reuses the maintenance banner approach on purpose (plan §4 B6-5): the config
 * is read at request time by `/api/health`, so an operator changing the
 * environment does not need a rebuild, and a statically rendered session never
 * inlines `process.env`. The banner is purely additive — it renders nothing
 * until the health payload arrives and accepts an injected `config` for tests.
 */

import { useEffect, useState } from "react";
import type { EnterpriseNotices, EnterpriseUploadNoticeMode } from "@/lib/runtime/enterprise-notices";
import {
  enterpriseDismissKey,
  enterpriseOnboardingBannerCopy,
  enterpriseSignalSourceLine,
  enterpriseUploadBannerCopy,
  type EnterpriseBannerCopy,
  type EnterpriseNoticeKind,
} from "@/lib/runtime/enterprise-notice-view";
import type { BannerLocale } from "@/lib/runtime/maintenance-view";
import { cn } from "@/lib/utils";

type HealthPayload = { enterprise?: Partial<EnterpriseNotices> | null } | null;

const EMPTY: EnterpriseNotices = {
  enabled: false,
  uploadNotice: null,
  uploadNoticeMode: "info",
  onboardingNotice: null,
  signalSource: null,
};

function parsePayload(body: unknown): EnterpriseNotices | null {
  if (!body || typeof body !== "object") return null;
  const enterprise = (body as HealthPayload)?.enterprise;
  if (!enterprise || typeof enterprise !== "object") return null;
  const mode: EnterpriseUploadNoticeMode = enterprise.uploadNoticeMode === "warning" ? "warning" : "info";
  return {
    enabled: enterprise.enabled === true,
    uploadNotice: typeof enterprise.uploadNotice === "string" ? enterprise.uploadNotice : null,
    uploadNoticeMode: mode,
    onboardingNotice: typeof enterprise.onboardingNotice === "string" ? enterprise.onboardingNotice : null,
    signalSource: typeof enterprise.signalSource === "string" ? enterprise.signalSource : null,
  };
}

const TONE_CLASS: Record<EnterpriseUploadNoticeMode, string> = {
  info: "border-b border-border bg-muted",
  warning: "border-b border-destructive/40 bg-destructive/10",
};

export type EnterpriseNoticeBannerProps = {
  /** Injected config for tests/SSR; when omitted the banner fetches `/api/health`. */
  config?: EnterpriseNotices;
  /** Forces the copy language; defaults to the document language after mount. */
  locale?: BannerLocale;
};

export function EnterpriseNoticeBanner({ config: injected, locale: injectedLocale }: EnterpriseNoticeBannerProps) {
  const [config, setConfig] = useState<EnterpriseNotices | null>(injected ?? null);
  const [dismissed, setDismissed] = useState<Record<EnterpriseNoticeKind, boolean>>({
    upload: false,
    onboarding: false,
  });
  const [locale, setLocale] = useState<BannerLocale>(injectedLocale ?? "zh");

  useEffect(() => {
    if (injectedLocale) return;
    setLocale(document.documentElement.lang.startsWith("en") ? "en" : "zh");
  }, [injectedLocale]);

  useEffect(() => {
    if (injected) return;
    const controller = new AbortController();
    let alive = true;
    fetch("/api/health", { cache: "no-store", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (alive) setConfig(parsePayload(body) ?? EMPTY);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      controller.abort();
    };
  }, [injected]);

  useEffect(() => {
    if (!config?.enabled) return;
    try {
      setDismissed({
        upload: window.sessionStorage.getItem(enterpriseDismissKey("upload", config)) === "1",
        onboarding: window.sessionStorage.getItem(enterpriseDismissKey("onboarding", config)) === "1",
      });
    } catch {
      // Storage can be unavailable (private mode); the banners still work.
    }
  }, [config]);

  if (!config?.enabled) return null;

  const upload = enterpriseUploadBannerCopy(config, locale);
  const onboarding = enterpriseOnboardingBannerCopy(config, locale);
  const signal = enterpriseSignalSourceLine(config, locale);
  const visible: { kind: EnterpriseNoticeKind; copy: EnterpriseBannerCopy }[] = [];
  if (upload && !dismissed.upload) visible.push({ kind: "upload", copy: upload });
  if (onboarding && !dismissed.onboarding) visible.push({ kind: "onboarding", copy: onboarding });
  if (visible.length === 0 && !signal) return null;

  const dismiss = (kind: EnterpriseNoticeKind) => {
    try {
      window.sessionStorage.setItem(enterpriseDismissKey(kind, config), "1");
    } catch {
      // Ignore storage failures; dismissing still hides it for this page.
    }
    setDismissed((prev) => ({ ...prev, [kind]: true }));
  };

  return (
    <div data-enterprise-notices="true">
      {visible.map(({ kind, copy }) => (
        <div
          key={kind}
          role="status"
          aria-live="polite"
          data-enterprise-notice={kind}
          data-enterprise-notice-mode={copy.tone}
          className={TONE_CLASS[copy.tone]}
        >
          <div className="mx-auto flex max-w-6xl items-start gap-3 px-4 py-2 text-sm text-foreground">
            <span className="mt-0.5 shrink-0 rounded border border-border bg-background px-2 py-0.5 text-[11px] font-medium">
              {copy.label}
            </span>
            <span className="min-w-0 flex-1">{copy.message}</span>
            <button
              type="button"
              aria-label={locale === "en" ? "Dismiss enterprise notice" : "关闭企业提示"}
              onClick={() => dismiss(kind)}
              className="shrink-0 rounded px-1 text-base leading-none text-muted-foreground transition-colors hover:text-foreground"
            >
              ×
            </button>
          </div>
        </div>
      ))}
      {signal ? (
        <div className="border-b border-border bg-background">
          <p
            data-enterprise-signal-source="true"
            className="mx-auto max-w-6xl px-4 py-1 text-[11px] text-muted-foreground"
          >
            {signal}
          </p>
        </div>
      ) : null}
    </div>
  );
}
