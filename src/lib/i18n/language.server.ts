import { cookies } from "next/headers";
import { LANG_COOKIE, LEGACY_LANG_COOKIE, parseLang, type UiLang } from "./language";

/**
 * Language for this request, read from the settings cookie.
 *
 * The settings sheet owns the write side (`bioagent.locale`). We fall back to
 * the pre-rename `bg_lang` cookie so an existing preference is not lost.
 */
export async function readUiLang(): Promise<UiLang> {
  const store = await cookies();
  const current = store.get(LANG_COOKIE)?.value;
  if (current) return parseLang(current);
  return parseLang(store.get(LEGACY_LANG_COOKIE)?.value);
}
