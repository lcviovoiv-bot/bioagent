import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { ChatView } from "@/components/workbench/biomni/BiomniWorkbench";
import { getCapturedSession } from "@/lib/biomni/captured-sessions";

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
  // captured prompt, plan, summary, todos and result metadata, so ChatView never
  // calls the live /api/chat or /api/projects surfaces for this id.
  const capturedSession = getCapturedSession(conversationId);
  return (
    <BioAgentShell activeRail="projects" compactSidebarOnMobile>
      <ChatView
        conversationId={conversationId}
        taskTitle={capturedSession?.title ?? ""}
        topbarSkill={capturedSession?.skill ?? skill}
        capturedSession={capturedSession}
      />
    </BioAgentShell>
  );
}
