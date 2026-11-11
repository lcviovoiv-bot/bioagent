"use client";

import { useI18n } from "@/lib/i18n";
import { ATLAS_ZH } from "./atlas-zh";

/**
 * 复刻页（Target Atlas / MJFF）里的英文原串：英文界面保持原样，
 * 中文界面查表替换；表里没有的条目回落英文。
 *
 * 用组件而不是 hook，是为了在深层子组件里也能直接替换文本节点，
 * 不必给每个组件都加 useI18n()。
 */
export function At({ en }: { en: string }) {
  const { locale } = useI18n();
  if (locale === "en") return <>{en}</>;
  return <>{ATLAS_ZH[en] ?? en}</>;
}
