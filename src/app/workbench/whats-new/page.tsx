import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { WhatsNewView } from "@/components/workbench/biomni/WhatsNewView";

export const metadata: Metadata = {
  title: { absolute: "What's New" },
  robots: { index: false, follow: false },
};

export default function WhatsNewPage() {
  return (
    <BioAgentShell activeRail="projects" compactSidebarOnMobile>
      <WhatsNewView />
    </BioAgentShell>
  );
}
