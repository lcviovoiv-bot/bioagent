import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SettingsLayout } from "@/components/workbench/biomni/SettingsLayout";
import { BillingPanel } from "@/components/workbench/biomni/settings-panels";

export const metadata: Metadata = {
  title: { absolute: "设置 · 用量与账单" },
  robots: { index: false, follow: false },
};

export default function SettingsPage() {
  return (
    <BioAgentShell activeRail="projects">
      <SettingsLayout>
        <BillingPanel />
      </SettingsLayout>
    </BioAgentShell>
  );
}
