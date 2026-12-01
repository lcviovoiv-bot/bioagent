import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { CreateProjectView } from "@/components/workbench/biomni/CreateProjectView";

export const metadata: Metadata = {
  title: { absolute: "新建项目 · BioAgent" },
  robots: { index: false, follow: false },
};

export default function ProjectsNewPage() {
  return (
    <BioAgentShell activeRail="projects" variant="picker">
      <CreateProjectView />
    </BioAgentShell>
  );
}
