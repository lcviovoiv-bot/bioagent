import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { ChatView } from "@/components/workbench/biomni/BiomniWorkbench";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";
import { readCapabilities } from "@/lib/runtime/capabilities";

export const metadata: Metadata = {
  title: { absolute: "Task" },
  robots: { index: false, follow: false },
};

export default async function TaskAliasPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <BioAgentShell activeRail="projects" compactSidebarOnMobile>
      <ChatView conversationId={decodeURIComponent(id)} taskTitle="" biomniGate={a1GateMode() === "biomni"} sessionDetailSource={readCapabilities().sessionDetailSource} drawMolecule={readCapabilities().drawMolecule} autoModeAvailable={readCapabilities().autoMode} showSubagentTrace={readCapabilities().subagentTrace} />
    </BioAgentShell>
  );
}
