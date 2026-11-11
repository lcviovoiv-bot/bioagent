import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SkillsView } from "@/components/workbench/biomni/SkillsView";

export const metadata: Metadata = {
  title: { absolute: "Skills" },
  robots: { index: false, follow: false },
};

export default function SkillsPage() {
  return (
    <BioAgentShell activeRail="skills" compactSidebarOnMobile hideSidebar>
      <SkillsView />
    </BioAgentShell>
  );
}
