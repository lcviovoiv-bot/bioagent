import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { ProjectSharingView } from "@/components/workbench/biomni/ProjectSharingView";

export const metadata: Metadata = {
  title: { absolute: "Share project" },
  robots: { index: false, follow: false },
};

export default async function ProjectSharingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <BioAgentShell key={id} activeRail="projects" selectedProjectId={id}>
      <ProjectSharingView projectId={id} />
    </BioAgentShell>
  );
}
