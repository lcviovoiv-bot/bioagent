/**
 * Pure view helpers for the maintenance banner.
 *
 * Kept separate from the component so the copy and the dismissal key can be
 * unit-tested without a DOM. The banner itself only decides *when* to show.
 */

import type { MaintenanceConfig } from "./maintenance";

export type BannerLocale = "zh" | "en";

export type MaintenanceBannerCopy = {
  /** Short badge, e.g. 维护中 / Maintenance. */
  label: string;
  /** Operator message, or the built-in fallback when none was set. */
  message: string;
  /** "预计恢复：<time>" line, or null when no end time was configured. */
  eta: string | null;
};

const FALLBACK_MESSAGE: Record<BannerLocale, string> = {
  zh: "部分功能暂时不可用，请稍后再试。",
  en: "Some features are temporarily unavailable. Please try again later.",
};

const LABEL: Record<BannerLocale, string> = { zh: "维护中", en: "Maintenance" };

const ETA_PREFIX: Record<BannerLocale, string> = { zh: "预计恢复：", en: "Expected back: " };

export function maintenanceBannerCopy(
  config: Pick<MaintenanceConfig, "message" | "endTime">,
  locale: BannerLocale,
): MaintenanceBannerCopy {
  return {
    label: LABEL[locale],
    message: config.message?.trim() || FALLBACK_MESSAGE[locale],
    eta: config.endTime ? `${ETA_PREFIX[locale]}${config.endTime}` : null,
  };
}

/**
 * Dismissal is per notice, not per banner: changing the message or the end time
 * must show the banner again, so both feed the key. A new notice therefore needs
 * no extra operator action.
 */
export function maintenanceDismissKey(config: Pick<MaintenanceConfig, "message" | "endTime">): string {
  return `maintenance-dismissed:${config.message ?? ""}|${config.endTime ?? ""}`;
}
