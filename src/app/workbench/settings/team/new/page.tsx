import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { CreateTeamView } from "@/components/workbench/biomni/create-team-view";

export const metadata: Metadata = {
  title: { absolute: "设置 · 创建团队" },
  robots: { index: false, follow: false },
};

export default function CreateTeamPage() {
  return (
    <BioAgentShell activeRail="projects">
      <CreateTeamView />
    </BioAgentShell>
  );
}
