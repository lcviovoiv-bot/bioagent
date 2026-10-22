import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SettingsLayout } from "@/components/workbench/biomni/SettingsLayout";
import { ProfilePanel } from "@/components/workbench/biomni/settings-panels";

export const metadata: Metadata = {
  title: { absolute: "设置 · 个人资料" },
  robots: { index: false, follow: false },
};

export default function SettingsProfilePage() {
  return (
    <BioAgentShell activeRail="projects">
      <SettingsLayout>
        <ProfilePanel />
      </SettingsLayout>
    </BioAgentShell>
  );
}
