"use client";

/**
 * Cookie consent banner + settings dialog.
 *
 * The banner is the visitor-facing half of `src/lib/consent/view.ts`: the rules
 * (what a decision means, when a stored record is valid) live there and are
 * unit-tested; this file only renders them and writes the result back.
 *
 * Rendering rules worth knowing:
 * - Nothing is painted until the stored record has been read on the client, so a
 *   visitor who already answered never sees a banner flash on navigation.
 * - Closing the banner with the × is *not* an answer: it hides the banner for
 *   this session and leaves the optional category switched off, the same state
 *   as `Decline`. It deliberately does not write a record, so the banner returns
 *   next visit instead of pretending consent was given.
 * - The banner reports what the product actually stores. Necessary cookies are
 *   the session and `bioagent.locale`; analytics ships disabled.
 */

import { useCallback, useEffect, useId, useState } from "react";
import { useI18n } from "@/lib/i18n";
import {
  CONSENT_COOKIE,
  consentCopy,
  makeConsent,
  readConsent,
  writeConsent,
  type ConsentRecord,
} from "@/lib/consent/view";

const COOKIE_MAX_AGE = 60 * 60 * 24 * 180;

function writeConsentCookie(value: string) {
  document.cookie = `${CONSENT_COOKIE}=${value}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`;
}

export type CookieConsentProps = {
  /** Injected for tests/SSR: skips the storage read and starts from this record. */
  initial?: ConsentRecord | null;
  /** Forces the copy language; defaults to the active UI locale. */
  locale?: "zh" | "en";
};

export function CookieConsent({ initial, locale: injectedLocale }: CookieConsentProps) {
  const { locale: uiLocale } = useI18n();
  const locale = injectedLocale ?? uiLocale;
  const copy = consentCopy(locale);

  // `undefined` = still reading storage; `null` = read, nothing decided.
  const [record, setRecord] = useState<ConsentRecord | null | undefined>(
    initial === undefined ? undefined : initial,
  );
  const [dismissed, setDismissed] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [analyticsDraft, setAnalyticsDraft] = useState(false);

  useEffect(() => {
    if (initial !== undefined) return;
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {
      storage = null;
    }
    setRecord(readConsent(storage));
  }, [initial]);

  const decide = useCallback(
    (choice: "accepted" | "declined" | "custom", analytics: boolean) => {
      const next = makeConsent(choice, analytics);
      let storage: Storage | null = null;
      try {
        storage = window.localStorage;
      } catch {
        storage = null;
      }
      writeConsent(next, storage, { write: writeConsentCookie });
      setRecord(next);
      setPanelOpen(false);
    },
    [],
  );

  if (record === undefined) return null;
  if (record !== null || dismissed) return null;

  const openSettings = () => {
    // The banner only renders before a decision, so the dialog always opens from
    // the default: optional categories off, and the visitor has to opt in.
    setAnalyticsDraft(false);
    setPanelOpen(true);
  };

  return (
    <>
      <div
        role="region"
        aria-label={copy.title}
        data-cookie-consent="banner"
        className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-background/95 shadow-[0_-4px_24px_rgba(0,0,0,0.08)] backdrop-blur"
      >
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1 text-sm leading-relaxed">
            <p className="font-medium text-foreground">{copy.title}</p>
            <p className="mt-1 text-muted-foreground">{copy.body}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openSettings}
              className="rounded-lg border border-input px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {copy.settings}
            </button>
            <button
              type="button"
              onClick={() => decide("declined", false)}
              className="rounded-lg border border-input px-3 py-1.5 text-sm transition-colors hover:bg-accent"
            >
              {copy.decline}
            </button>
            <button
              type="button"
              onClick={() => decide("accepted", true)}
              className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]"
            >
              {copy.acceptAll}
            </button>
            <button
              type="button"
              aria-label={copy.close}
              onClick={() => setDismissed(true)}
              className="rounded px-1 text-lg leading-none text-muted-foreground transition-colors hover:text-foreground"
            >
              ×
            </button>
          </div>
        </div>
      </div>
      {panelOpen && (
        <ConsentDialog
          copy={copy}
          analytics={analyticsDraft}
          onAnalyticsChange={setAnalyticsDraft}
          onCancel={() => setPanelOpen(false)}
          onSave={() => decide("custom", analyticsDraft)}
        />
      )}
    </>
  );
}

function ConsentDialog({
  copy,
  analytics,
  onAnalyticsChange,
  onCancel,
  onSave,
}: {
  copy: ReturnType<typeof consentCopy>;
  analytics: boolean;
  onAnalyticsChange: (next: boolean) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const analyticsId = useId();
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={copy.dialogTitle}
        className="w-full max-w-lg rounded-xl border border-border bg-background p-5 shadow-xl"
      >
        <h2 className="text-base font-semibold">{copy.dialogTitle}</h2>
        <div className="mt-4 space-y-4 text-sm">
          <div className="rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">{copy.necessaryTitle}</span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                {copy.alwaysOn}
              </span>
            </div>
            <p className="mt-1 text-muted-foreground">{copy.necessaryBody}</p>
          </div>
          <div className="rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor={analyticsId} className="font-medium">
                {copy.analyticsTitle}
              </label>
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                {copy.optional}
                <input
                  id={analyticsId}
                  type="checkbox"
                  checked={analytics}
                  onChange={(event) => onAnalyticsChange(event.target.checked)}
                  className="h-4 w-4 accent-[var(--primary)]"
                />
              </span>
            </div>
            <p className="mt-1 text-muted-foreground">{copy.analyticsBody}</p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-input px-3 py-1.5 text-sm transition-colors hover:bg-accent"
          >
            {copy.close}
          </button>
          <button
            type="button"
            onClick={onSave}
            className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]"
          >
            {copy.save}
          </button>
        </div>
      </div>
    </div>
  );
}
