/**
 * UI language plumbing.
 *
 * Kept dependency-free so both server components and the settings sheet can
 * import it. The cookie is the source of truth for server rendering; the
 * localStorage mirror only exists so the settings panel can paint instantly.
 *
 * `LOCALE_COOKIE` is re-exported from `messages.ts` — the settings sheet writes
 * that cookie, and docs pages read it, so both sides must agree on one name.
 * `LEGACY_LANG_COOKIE` is still honoured on read so browsers that stored the
 * older `bg_lang` value keep their preference instead of snapping back to zh.
 */

import { LOCALE_COOKIE } from "./messages";

export const LANG_COOKIE = LOCALE_COOKIE;
export const LEGACY_LANG_COOKIE = "bg_lang";
export const LANG_STORAGE_KEY = LOCALE_COOKIE;
export const LANG_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export type UiLang = "zh" | "en";

export function parseLang(value: string | null | undefined): UiLang {
  return value === "en" ? "en" : "zh";
}

export function langLabel(lang: UiLang): string {
  return lang === "en" ? "English" : "中文";
}
