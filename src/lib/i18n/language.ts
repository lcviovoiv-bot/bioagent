/**
 * UI language plumbing.
 *
 * Kept dependency-free so both server components and the settings sheet can
 * import it. The cookie is the source of truth for server rendering; the
 * localStorage mirror only exists so the settings panel can paint instantly.
 */

export const LANG_COOKIE = "bg_lang";
export const LANG_STORAGE_KEY = "bg-lang";
export const LANG_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export type UiLang = "zh" | "en";

export function parseLang(value: string | null | undefined): UiLang {
  return value === "en" ? "en" : "zh";
}

export function langLabel(lang: UiLang): string {
  return lang === "en" ? "English" : "中文";
}
