"use client";

import { Loader2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";

export function SkillLoading() {
  const { locale } = useI18n();

  return (
    <main
      aria-busy="true"
      data-testid="skill-loading"
      className="flex h-full min-h-0 items-center justify-center bg-background text-foreground"
    >
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {locale === "en" ? "Loading skill..." : "正在加载技能…"}
      </p>
    </main>
  );
}
