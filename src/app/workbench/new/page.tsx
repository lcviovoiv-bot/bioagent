import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { NewTaskView } from "@/components/workbench/biomni/NewTaskView";

export const metadata: Metadata = {
  title: { absolute: "新建任务" },
  robots: { index: false, follow: false },
};

export default function NewTaskPage() {
  return (
    <BioAgentShell activeRail="projects" initialSidebarWidth={280}>
      <NewTaskView />
    </BioAgentShell>
  );
}
