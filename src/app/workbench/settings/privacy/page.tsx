import type { Metadata } from "next";
import Link from "next/link";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SettingsLayout } from "@/components/workbench/biomni/SettingsLayout";
import { PrivacyPanel } from "@/components/workbench/biomni/settings-panels";
import { T } from "@/lib/i18n";

export const metadata: Metadata = {
  title: { absolute: "设置 · 隐私" },
  robots: { index: false, follow: false },
};

export default function SettingsPrivacyPage() {
  return (
    <BioAgentShell activeRail="projects">
      <SettingsLayout>
        <PrivacyPanel />
        <div className="mt-4 flex flex-wrap gap-4 text-sm">
          <Link href="/privacy" className="text-primary underline-offset-4 hover:underline">
            <T>{"隐私政策"}</T></Link>
          <Link href="/account/delete" className="text-destructive underline-offset-4 hover:underline">
            <T>{"账户注销与数据删除"}</T></Link>
        </div>
      </SettingsLayout>
    </BioAgentShell>
  );
}
