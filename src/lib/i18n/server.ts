import type { Locale } from "@/lib/i18n/messages";
import { readUiLang } from "@/lib/i18n/language.server";

/**
 * 服务端读语言偏好（layout 用）：bioagent.locale 优先，旧 bg_lang 兜底，
 * 默认中文。与客户端 setLocale 写的是同一组 cookie，因此 SSR 首屏的
 * html lang / initialLocale 与切换后的界面语言一致。
 */
export async function readLocale(): Promise<Locale> {
  return (await readUiLang()) === "en" ? "en" : "zh";
}
