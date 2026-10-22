import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { PipelinesView } from "@/components/workbench/biomni/PipelinesView";

export const metadata: Metadata = {
  title: { absolute: "流水线" },
  robots: { index: false, follow: false },
};

export default function PipelinesPage() {
  return (
    <BioAgentShell activeRail="pipelines">
      <PipelinesView />
    </BioAgentShell>
  );
}
