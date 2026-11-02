import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { PipelinesView } from "@/components/workbench/biomni/PipelinesView";
import { buildRelatedStatus } from "@/lib/biomni/pipeline-hub-status";

export const metadata: Metadata = {
  title: { absolute: "流水线" },
  robots: { index: false, follow: false },
};

export default function PipelinesPage() {
  const relatedStatus = buildRelatedStatus();
  return (
    <BioAgentShell activeRail="pipelines" compactSidebarOnMobile>
      <PipelinesView relatedStatus={relatedStatus} />
    </BioAgentShell>
  );
}
