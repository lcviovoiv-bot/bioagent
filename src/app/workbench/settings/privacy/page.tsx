import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SettingsLayout } from "@/components/workbench/biomni/SettingsLayout";
import { PrivacyPanel } from "@/components/workbench/biomni/settings-panels";

export const metadata: Metadata = {
  title: { absolute: "设置 · 隐私" },
  robots: { index: false, follow: false },
};

export default function SettingsPrivacyPage() {
  return (
    <BioAgentShell activeRail="projects">
      <SettingsLayout>
        <PrivacyPanel />
      </SettingsLayout>
    </BioAgentShell>
  );
}
