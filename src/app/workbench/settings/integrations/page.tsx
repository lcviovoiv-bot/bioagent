import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SettingsLayout } from "@/components/workbench/biomni/SettingsLayout";
import { IntegrationsPanel } from "@/components/workbench/biomni/settings-panels";

export const metadata: Metadata = {
  title: { absolute: "设置 · 外部集成" },
  robots: { index: false, follow: false },
};

export default function SettingsIntegrationsPage() {
  return (
    <BioAgentShell activeRail="projects">
      <SettingsLayout>
        <IntegrationsPanel />
      </SettingsLayout>
    </BioAgentShell>
  );
}
