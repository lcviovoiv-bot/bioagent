"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { LOCALE_COOKIE, MESSAGES, type Locale, type MessageKey } from "@/lib/i18n/messages";
import { TEXT_EN } from "@/lib/i18n/text-en";

export { LOCALE_COOKIE };

type I18nValue = {
  locale: Locale;
  setLocale: (next: Locale) => void;
  /** 取词条；`vars` 里的值会替换文案中的 `{key}` 占位 */
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  /** 按中文字面量翻译：keyed 词条优先，其次 TEXT_EN 字面量表，最后回落原文 */
  tx: (zh: string) => string;
  /** 相对时间：中文「3 天前」，英文「3d ago」（与平台同款紧凑写法） */
  formatRelative: (iso?: string) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

export function LocaleProvider({
  initialLocale = "zh",
  children,
}: {
  initialLocale?: Locale;
  children: React.ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const router = useRouter();

  // 以 cookie 为准，但允许其它标签页 / 旧 localStorage 偏好兜底
  useEffect(() => {
    if (initialLocale !== "zh") return;
    try {
      const saved = window.localStorage.getItem(LOCALE_COOKIE);
      if (saved === "en" || saved === "zh") setLocaleState(saved);
    } catch {
      /* 隐私模式下忽略 */
    }
  }, [initialLocale]);

  useEffect(() => {
    document.documentElement.lang = locale === "en" ? "en" : "zh-CN";
  }, [locale]);

  const setLocale = useCallback(
    (next: Locale) => {
      setLocaleState(next);
      try {
        window.localStorage.setItem(LOCALE_COOKIE, next);
      } catch {
        /* 忽略 */
      }
      // 一年有效期，写 cookie 是为了让服务端首屏就渲染成正确语言，避免刷新闪一下
      document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
      // 文档正文等服务端渲染内容读的是同一个 cookie，这里补一次刷新，
      // 否则停留在 /docs 时切换语言只有导航与按钮变、正文不变。
      router.refresh();
    },
    [router],
  );

  const t = useCallback(
    (key: MessageKey, vars?: Record<string, string | number>) => {
      const raw = MESSAGES[locale][key] ?? MESSAGES.zh[key] ?? key;
      if (!vars) return raw;
      return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
        vars[name] === undefined ? m : String(vars[name]),
      );
    },
    [locale],
  );

  const tx = useCallback(
    (zh: string) => {
      if (locale !== "en") return zh;
      const keyed = (MESSAGES.en as unknown as Record<string, string>)[zh];
      return keyed ?? TEXT_EN[zh] ?? zh;
    },
    [locale],
  );

  const formatRelative = useCallback(
    (iso?: string) => {
      if (!iso) return "";
      const at = new Date(iso).getTime();
      if (!Number.isFinite(at)) return "";
      const min = Math.floor((Date.now() - at) / 60000);
      if (locale === "en") {
        if (min < 1) return "just now";
        if (min < 60) return `${min}m ago`;
        const hr = Math.floor(min / 60);
        if (hr < 24) return `${hr}h ago`;
        return `${Math.floor(hr / 24)}d ago`;
      }
      if (min < 1) return "刚刚";
      if (min < 60) return `${min} 分钟前`;
      const hr = Math.floor(min / 60);
      if (hr < 24) return `${hr} 小时前`;
      return `${Math.floor(hr / 24)} 天前`;
    },
    [locale],
  );

  const value = useMemo(
    () => ({ locale, setLocale, t, tx, formatRelative }),
    [locale, setLocale, t, tx, formatRelative],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * 把带中文字面量的 JSX 文案包一层：<T>保存</T>。
 * 纯客户组件，不改变 DOM 语义；切换语言时随 context 立即重渲染。
 */
export function T({ children }: { children: string }) {
  const { tx } = useI18n();
  return <>{tx(children)}</>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    // 组件偶尔在 provider 外被渲染（测试 / 独立预览）时退回中文，不抛错打断页面
    return {
      locale: "zh",
      setLocale: () => {},
      t: (key, vars) => {
        const raw = MESSAGES.zh[key] ?? key;
        if (!vars) return raw;
        return raw.replace(/\{(\w+)\}/g, (match, name: string) =>
          vars[name] === undefined ? match : String(vars[name]),
        );
      },
      tx: (zh) => (MESSAGES.zh as unknown as Record<string, string>)[zh] ?? zh,
      formatRelative: () => "",
    };
  }
  return ctx;
}
