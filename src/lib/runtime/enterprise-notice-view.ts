/**
 * Pure view helpers for the enterprise notice banners (B6-5).
 *
 * Same split as `maintenance-view.ts`: copy and dismissal keys are testable
 * without a DOM, the component only decides when to render. Upstream has no
 * captured copy for these flags, so the strings are product-defined (zh/en).
 */

import type {
  EnterpriseNotices,
  EnterpriseUploadNoticeMode,
} from "./enterprise-notices";
import type { BannerLocale } from "./maintenance-view";

export type EnterpriseNoticeKind = "upload" | "onboarding";

export type EnterpriseBannerCopy = {
  label: string;
  message: string;
  tone: EnterpriseUploadNoticeMode;
};

const LABELS: Record<EnterpriseNoticeKind, Record<BannerLocale, string>> = {
  upload: { zh: "企业上传提示", en: "Enterprise upload notice" },
  onboarding: { zh: "企业开通提示", en: "Enterprise onboarding notice" },
};

const SIGNAL_PREFIX: Record<BannerLocale, string> = { zh: "信号来源：", en: "Signal source: " };

export function enterpriseUploadBannerCopy(
  config: Pick<EnterpriseNotices, "uploadNotice" | "uploadNoticeMode">,
  locale: BannerLocale,
): EnterpriseBannerCopy | null {
  const message = config.uploadNotice?.trim();
  if (!message) return null;
  return { label: LABELS.upload[locale], message, tone: config.uploadNoticeMode };
}

export function enterpriseOnboardingBannerCopy(
  config: Pick<EnterpriseNotices, "onboardingNotice">,
  locale: BannerLocale,
): EnterpriseBannerCopy | null {
  const message = config.onboardingNotice?.trim();
  if (!message) return null;
  return { label: LABELS.onboarding[locale], message, tone: "info" };
}

export function enterpriseSignalSourceLine(
  config: Pick<EnterpriseNotices, "signalSource">,
  locale: BannerLocale,
): string | null {
  const source = config.signalSource?.trim();
  if (!source) return null;
  return `${SIGNAL_PREFIX[locale]}${source}`;
}

/**
 * Dismissal is per notice and per text: editing the message in the environment
 * must show the banner again without any extra operator action.
 */
export function enterpriseDismissKey(
  kind: EnterpriseNoticeKind,
  config: Pick<EnterpriseNotices, "uploadNotice" | "onboardingNotice">,
): string {
  const message = (kind === "upload" ? config.uploadNotice : config.onboardingNotice) ?? "";
  return `enterprise-dismissed:${kind}:${message}`;
}
