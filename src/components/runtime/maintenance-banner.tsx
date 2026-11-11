"use client";

import { useEffect, useState } from "react";
import type { MaintenanceConfig } from "@/lib/runtime/maintenance";
import { maintenanceBannerCopy, maintenanceDismissKey, type BannerLocale } from "@/lib/runtime/maintenance-view";

type HealthPayload = { maintenance?: Partial<MaintenanceConfig> | null } | null;

function parsePayload(body: unknown): MaintenanceConfig | null {
  if (!body || typeof body !== "object") return null;
  const maintenance = (body as HealthPayload)?.maintenance;
  if (!maintenance || typeof maintenance !== "object") return null;
  return {
    enabled: maintenance.enabled === true,
    message: typeof maintenance.message === "string" ? maintenance.message : null,
    endTime: typeof maintenance.endTime === "string" ? maintenance.endTime : null,
  };
}

/**
 * Site-wide maintenance notice.
 *
 * Why the client fetches `/api/health` instead of rendering on the server:
 * a server component that reads `process.env` is evaluated at *build* time on
 * statically rendered routes, which is exactly the Biomni behaviour #496 WP7-i
 * asks us to avoid. Making the root layout `force-dynamic` would drop static
 * generation for every marketing page, and a middleware gate is a bigger
 * blast radius than a non-critical banner needs.
 *
 * The banner is therefore purely additive: it renders nothing until the health
 * payload arrives, and it accepts an injected `config` for tests.
 */
export function MaintenanceBanner({ config: injected }: { config?: MaintenanceConfig }) {
  const [config, setConfig] = useState<MaintenanceConfig | null>(injected ?? null);
  const [dismissed, setDismissed] = useState(false);
  const [locale, setLocale] = useState<BannerLocale>("zh");

  useEffect(() => {
    setLocale(document.documentElement.lang.startsWith("en") ? "en" : "zh");
  }, []);

  useEffect(() => {
    if (injected) return;
    const controller = new AbortController();
    let alive = true;
    fetch("/api/health", { cache: "no-store", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (alive) setConfig(parsePayload(body));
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
      const key = maintenanceDismissKey(config);
      if (window.sessionStorage.getItem(key) === "1") setDismissed(true);
    } catch {
      // Storage can be unavailable (private mode); the banner still works.
    }
  }, [config]);

  if (!config?.enabled || dismissed) return null;

  const copy = maintenanceBannerCopy(config, locale);
  return (
    <div role="status" aria-live="polite" className="border-b border-border bg-muted" data-maintenance-banner="true">
      <div className="mx-auto flex max-w-6xl items-start gap-3 px-4 py-2 text-sm text-foreground">
        <span className="mt-0.5 shrink-0 rounded border border-border bg-background px-2 py-0.5 text-[11px] font-medium">
          {copy.label}
        </span>
        <span className="min-w-0 flex-1">{copy.message}</span>
        {copy.eta ? <span className="shrink-0 text-xs text-muted-foreground">{copy.eta}</span> : null}
        <button
          type="button"
          aria-label={locale === "en" ? "Dismiss maintenance notice" : "关闭维护公告"}
          onClick={() => {
            try {
              window.sessionStorage.setItem(maintenanceDismissKey(config), "1");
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
