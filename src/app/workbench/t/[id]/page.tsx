import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { ChatView } from "@/components/workbench/biomni/BiomniWorkbench";
import { getCapturedSession, getCapturedSidebar } from "@/lib/biomni/captured-sessions";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";
import { readCapabilities } from "@/lib/runtime/capabilities";

export const metadata: Metadata = {
  title: { absolute: "任务" },
  robots: { index: false, follow: false },
};

export default async function TaskPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ skill?: string }>;
}) {
  const { id } = await params;
  const { skill } = await searchParams;
  const conversationId = decodeURIComponent(id);
  // Read-only replay of a real captured Biomni session: the fixture carries the
  // captured prompt, plan, summary, todos, result metadata and sidebar (task
  // list + uploads), so this route never calls the live chat/project APIs.
  const capturedSession = getCapturedSession(conversationId);
  const capturedSidebar = getCapturedSidebar(conversationId);
  return (
    <BioAgentShell
      activeRail="projects"
      compactSidebarOnMobile
      capturedProjectName={capturedSidebar?.projectName}
      capturedTasks={capturedSidebar?.tasks}
      capturedFiles={capturedSidebar?.files}
      capturedFlatTasks={capturedSidebar?.flatTasks}
      capturedDoneCollapsed={capturedSidebar?.doneCollapsed}
    >
      <ChatView
        conversationId={conversationId}
        taskTitle={capturedSession?.title ?? ""}
        topbarSkill={capturedSession?.skill ?? skill}
        capturedSession={capturedSession}
        biomniGate={a1GateMode() === "biomni"}
        sessionDetailSource={readCapabilities().sessionDetailSource}
        drawMolecule={readCapabilities().drawMolecule}
        autoModeAvailable={readCapabilities().autoMode}
        showSubagentTrace={readCapabilities().subagentTrace}
      />
    </BioAgentShell>
  );
}
