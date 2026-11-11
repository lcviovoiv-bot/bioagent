"use client";

/**
 * EU AI Act region notice (B6-7): a banner for visitors whose browser locale
 * points at the EU/EEA while `EU_AI_ACT_CONTROLS` is enabled.
 *
 * Same additive pattern as the maintenance banner: the runtime flag arrives via
 * `/api/health` (request time, no rebuild), and the banner renders nothing when
 * the flag is off, the mode is `off`, or the locale is outside the EU/EEA.
 * Detection is deliberately locale-based — the product has no geo-IP source —
 * and is documented as such in the PR.
 */

import { useEffect, useState } from "react";
import type { EuAiActControls } from "@/lib/runtime/eu-ai-act";
import {
  euAiActDismissKey,
  euAiActNoticeCopy,
  shouldShowEuRegionNotice,
} from "@/lib/runtime/eu-ai-act-view";
import type { BannerLocale } from "@/lib/runtime/maintenance-view";

type HealthPayload = { euAiAct?: Partial<EuAiActControls> | null } | null;

const OFF: EuAiActControls = { enabled: false, regionNotice: "off", exportDeclaration: false };

function parsePayload(body: unknown): EuAiActControls | null {
  if (!body || typeof body !== "object") return null;
  const controls = (body as HealthPayload)?.euAiAct;
  if (!controls || typeof controls !== "object") return null;
  const mode =
    controls.regionNotice === "always" || controls.regionNotice === "off" || controls.regionNotice === "auto"
      ? controls.regionNotice
      : "off";
  return {
    enabled: controls.enabled === true,
    regionNotice: mode,
    exportDeclaration: controls.exportDeclaration === true,
  };
}

function browserLanguages(): string[] {
  if (typeof navigator === "undefined") return [];
  const list = Array.isArray(navigator.languages) ? navigator.languages.filter(Boolean) : [];
  if (list.length > 0) return [...list];
  return navigator.language ? [navigator.language] : [];
}

export type EuAiActNoticeProps = {
  /** Injected config for tests/SSR; when omitted the banner fetches `/api/health`. */
  config?: EuAiActControls;
  /** Injected browser languages for tests; defaults to `navigator.languages`. */
  languages?: readonly string[];
  /** Forces the copy language; defaults to the document language after mount. */
  locale?: BannerLocale;
};

export function EuAiActNotice({ config: injected, languages: injectedLanguages, locale: injectedLocale }: EuAiActNoticeProps) {
  const [config, setConfig] = useState<EuAiActControls | null>(injected ?? null);
  const [languages, setLanguages] = useState<readonly string[]>(injectedLanguages ?? []);
  const [dismissed, setDismissed] = useState(false);
  const [locale, setLocale] = useState<BannerLocale>(injectedLocale ?? "zh");

  useEffect(() => {
    if (injectedLocale) return;
    setLocale(document.documentElement.lang.startsWith("en") ? "en" : "zh");
  }, [injectedLocale]);

  useEffect(() => {
    if (injectedLanguages) return;
    setLanguages(browserLanguages());
  }, [injectedLanguages]);

  useEffect(() => {
    if (injected) return;
    const controller = new AbortController();
    let alive = true;
    fetch("/api/health", { cache: "no-store", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (alive) setConfig(parsePayload(body) ?? OFF);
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
      if (window.sessionStorage.getItem(euAiActDismissKey(config)) === "1") setDismissed(true);
    } catch {
      // Storage can be unavailable (private mode); the banner still works.
    }
  }, [config]);

  if (!config || !shouldShowEuRegionNotice(config, languages) || dismissed) return null;

  const copy = euAiActNoticeCopy(locale);
  return (
    <div
      role="status"
      aria-live="polite"
      data-eu-ai-act-notice="true"
      className="border-b border-border bg-muted"
    >
      <div className="mx-auto flex max-w-6xl items-start gap-3 px-4 py-2 text-sm text-foreground">
        <span className="mt-0.5 shrink-0 rounded border border-border bg-background px-2 py-0.5 text-[11px] font-medium">
          {copy.label}
        </span>
        <span className="min-w-0 flex-1">{copy.message}</span>
        <button
          type="button"
          aria-label={locale === "en" ? "Dismiss EU AI Act notice" : "关闭 EU AI Act 提示"}
          onClick={() => {
            try {
              window.sessionStorage.setItem(euAiActDismissKey(config), "1");
            } catch {
              // Ignore storage failures; dismissing still hides it for this page.
            }
            setDismissed(true);
          }}
          className="shrink-0 rounded px-1 text-base leading-none text-muted-foreground transition-colors hover:text-foreground"
        >
          ×
        </button>
      </div>
    </div>
  );
}
