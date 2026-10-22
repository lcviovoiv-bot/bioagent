import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SettingsLayout } from "@/components/workbench/biomni/SettingsLayout";
import { PersonalizationPanel } from "@/components/workbench/biomni/settings-panels";

export const metadata: Metadata = {
  title: { absolute: "设置 · 个性化" },
  robots: { index: false, follow: false },
};

export default function SettingsPersonalizationPage() {
  return (
    <BioAgentShell activeRail="projects">
      <SettingsLayout>
        <PersonalizationPanel />
      </SettingsLayout>
    </BioAgentShell>
  );
}
