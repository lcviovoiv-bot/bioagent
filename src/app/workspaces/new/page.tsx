import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { CreateTeamView } from "@/components/workbench/biomni/create-team-view";

export const metadata: Metadata = {
  title: { absolute: "Create Team" },
  robots: { index: false, follow: false },
};

export default function NewWorkspacePage() {
  return (
    <BioAgentShell activeRail="projects">
      <CreateTeamView />
    </BioAgentShell>
  );
}
