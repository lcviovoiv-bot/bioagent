import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { ProjectTasksView } from "@/components/workbench/biomni/ProjectTasksView";

export const metadata: Metadata = {
  title: { absolute: "Tasks" },
  robots: { index: false, follow: false },
};

export default async function ProjectTasksPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <BioAgentShell key={id} activeRail="projects" selectedProjectId={id}>
      <ProjectTasksView projectId={id} />
    </BioAgentShell>
  );
}
