import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SettingsLayout } from "@/components/workbench/biomni/SettingsLayout";
import { OrganizationTeamPanel } from "@/components/workbench/biomni/OrganizationTeamPanel";

export const metadata: Metadata = {
  title: { absolute: "设置 · 团队" },
  robots: { index: false, follow: false },
};

export default function SettingsTeamPage() {
  return (
    <BioAgentShell activeRail="projects">
      <SettingsLayout>
        <OrganizationTeamPanel />
      </SettingsLayout>
    </BioAgentShell>
  );
}
