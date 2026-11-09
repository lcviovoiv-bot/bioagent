import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { NewTaskView } from "@/components/workbench/biomni/NewTaskView";
import { PRODUCT_NAME_ZH } from "@/lib/brand";

export const metadata: Metadata = {
  title: { absolute: `工作台 · ${PRODUCT_NAME_ZH}` },
  robots: { index: false, follow: false },
};

export default function WorkbenchPage() {
  return (
    <BioAgentShell activeRail="projects" compactSidebarOnMobile initialSidebarWidth={320}>
      <NewTaskView />
    </BioAgentShell>
  );
}
