import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { NewTaskView } from "@/components/workbench/biomni/NewTaskView";

export const metadata: Metadata = {
  title: { absolute: "Project" },
  robots: { index: false, follow: false },
};

export default function ProjectPage() {
  return (
    <BioAgentShell activeRail="projects">
      <NewTaskView appsCollapsed showCapabilities={false} />
    </BioAgentShell>
  );
}
