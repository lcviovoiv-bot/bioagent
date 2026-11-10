import type { ReactNode } from "react";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";

export default function PipelinesLayout({ children }: { children: ReactNode }) {
  return (
    <BioAgentShell activeRail="pipelines" compactSidebarOnMobile>
      {children}
    </BioAgentShell>
  );
}
