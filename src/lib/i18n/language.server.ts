import { cookies } from "next/headers";
import { LANG_COOKIE, parseLang, type UiLang } from "./language";

/** Language for this request, read from the settings cookie. */
export async function readUiLang(): Promise<UiLang> {
  const store = await cookies();
  return parseLang(store.get(LANG_COOKIE)?.value);
}
