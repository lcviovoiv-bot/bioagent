"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import type { DocLang } from "@/lib/docs/manifest";
import { cn } from "@/lib/utils";

export type DocsThemePreference = "system" | "light" | "dark";
type ResolvedDocsTheme = "light" | "dark";

const STORAGE_KEY = "bioagent.docs.theme";

type DocsThemeContextValue = {
  preference: DocsThemePreference;
  resolved: ResolvedDocsTheme;
  setPreference: (next: DocsThemePreference) => void;
  cyclePreference: () => void;
};

const DocsThemeContext = createContext<DocsThemeContextValue>({
  preference: "system",
  resolved: "light",
  setPreference: () => {},
  cyclePreference: () => {},
});

function readStoredPreference(): DocsThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") return raw;
  } catch {
    /* ignore storage failures */
  }
  return "system";
}

function getSystemTheme(): ResolvedDocsTheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function DocsThemeProvider({
  lang,
  children,
}: {
  lang: DocLang;
  children: React.ReactNode;
}) {
  const [preference, setPreferenceState] = useState<DocsThemePreference>("system");
  const [systemTheme, setSystemTheme] = useState<ResolvedDocsTheme>("light");

  useEffect(() => {
    setPreferenceState(readStoredPreference());
    setSystemTheme(getSystemTheme());

    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => {
      setSystemTheme(event.matches ? "dark" : "light");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const resolved: ResolvedDocsTheme = preference === "system" ? systemTheme : preference;

  const setPreference = useCallback((next: DocsThemePreference) => {
    setPreferenceState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  }, []);

  const cyclePreference = useCallback(() => {
    setPreferenceState((prev) => {
      const next: DocsThemePreference =
        prev === "system" ? "light" : prev === "light" ? "dark" : "system";
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({ preference, resolved, setPreference, cyclePreference }),
    [preference, resolved, setPreference, cyclePreference],
  );

  return (
    <DocsThemeContext.Provider value={value}>
      <div
        className="bioagent-docs flex min-h-screen flex-col transition-colors duration-150"
        data-docs-theme={resolved}
        data-docs-theme-pref={preference}
        data-ui-lang={lang}
      >
        {children}
      </div>
    </DocsThemeContext.Provider>
  );
}

export function useDocsTheme(): DocsThemeContextValue {
  return useContext(DocsThemeContext);
}

/** Compact single-button header toggle matching the Help Center top right bar. */
export function DocsThemeHeaderButton({ lang }: { lang: DocLang }) {
  const { preference, cyclePreference } = useDocsTheme();
  const label =
    lang === "zh"
      ? preference === "system"
        ? "主题：跟随系统（点击切换）"
        : preference === "light"
          ? "主题：浅色（点击切换）"
          : "主题：深色（点击切换）"
      : preference === "system"
        ? "Theme: System (click to switch)"
        : preference === "light"
          ? "Theme: Light (click to switch)"
          : "Theme: Dark (click to switch)";

  return (
    <button
      type="button"
      onClick={cyclePreference}
      aria-label={label}
      title={label}
      data-testid="docs-theme-toggle"
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[var(--docs-ink-muted)] transition-colors hover:border-[var(--docs-border)] hover:bg-[var(--docs-muted)] hover:text-[var(--docs-ink)]"
    >
      {preference === "system" ? (
        <Monitor className="h-4 w-4" strokeWidth={1.75} />
      ) : preference === "light" ? (
        <Sun className="h-4 w-4" strokeWidth={1.75} />
      ) : (
        <Moon className="h-4 w-4" strokeWidth={1.75} />
      )}
    </button>
  );
}

/** 3-state segmented theme switcher (system / light / dark) for the footer. */
export function DocsThemeSegmentedControl({ lang }: { lang: DocLang }) {
  const { preference, setPreference } = useDocsTheme();
  const options: {
    value: DocsThemePreference;
    label: string;
    icon: typeof Monitor;
  }[] = [
    { value: "system", label: lang === "zh" ? "跟随系统" : "System", icon: Monitor },
    { value: "light", label: lang === "zh" ? "浅色" : "Light", icon: Sun },
    { value: "dark", label: lang === "zh" ? "深色" : "Dark", icon: Moon },
  ];

  return (
    <div
      role="radiogroup"
      aria-label={lang === "zh" ? "切换外观主题" : "Color theme"}
      className="inline-flex items-center rounded-full border border-[var(--docs-border)] bg-[var(--docs-surface)] p-0.5"
    >
      {options.map(({ value, label, icon: Icon }) => {
        const active = preference === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={label}
            title={label}
            onClick={() => setPreference(value)}
            className={cn(
              "inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors",
              active
                ? "bg-[var(--docs-accent-soft)] text-[var(--docs-accent)]"
                : "text-[var(--docs-ink-subtle)] hover:text-[var(--docs-ink)]",
            )}
          >
            <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        );
      })}
    </div>
  );
}
