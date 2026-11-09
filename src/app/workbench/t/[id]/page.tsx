import type { Metadata } from "next";
import { BioAgentShell, type ListedFile, type SidebarTask } from "@/components/workbench/biomni/BiomniShell";
import { ChatView } from "@/components/workbench/biomni/BiomniWorkbench";
import { getCapturedSession } from "@/lib/biomni/captured-sessions";

const CAPTURED_TASKS: SidebarTask[] = [
  { id: "captured-airway-20261109", conversationId: "captured-airway-20261109", planId: "", title: "Bulk RNA-seq Analysis Plan", status: "chat", pipelineId: "", createdAt: new Date(Date.now() - 6 * 60_000).toISOString(), done: false },
  { id: "captured-geo", conversationId: "captured-geo", planId: "", title: "Explore a GEO dataset", status: "chat", pipelineId: "", createdAt: new Date(Date.now() - 14 * 86400_000).toISOString(), done: true },
  { id: "captured-test", conversationId: "captured-test", planId: "", title: "Test Message Acknowledgment", status: "chat", pipelineId: "", createdAt: new Date(Date.now() - 7 * 86400_000).toISOString(), done: true },
  { id: "captured-rea", conversationId: "captured-rea", planId: "", title: "REA tooluniverse dump", status: "chat", pipelineId: "", createdAt: new Date(Date.now() - 14 * 86400_000).toISOString(), done: true },
  { id: "captured-create", conversationId: "captured-create", planId: "", title: "test create", status: "chat", pipelineId: "", createdAt: new Date(Date.now() - 14 * 86400_000).toISOString(), done: true },
  { id: "captured-analyze", conversationId: "captured-analyze", planId: "", title: "Analyze gene expression data", status: "chat", pipelineId: "", createdAt: new Date(Date.now() - 14 * 86400_000).toISOString(), done: true },
  { id: "captured-what", conversationId: "captured-what", planId: "", title: "What can Biomni help me with?", status: "chat", pipelineId: "", createdAt: new Date(Date.now() - 14 * 86400_000).toISOString(), done: true },
];

const CAPTURED_FILES: ListedFile[] = [
  { id: "captured-metadata", name: "airway_metadata.csv", createdAt: new Date(Date.now() - 7 * 60_000).toISOString() },
  { id: "captured-rawcounts", name: "airway_rawcounts.csv", createdAt: new Date(Date.now() - 7 * 60_000).toISOString() },
];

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
    <BioAgentShell
      activeRail="projects"
      compactSidebarOnMobile
      initialSidebarWidth={320}
      capturedTasks={capturedSession ? CAPTURED_TASKS : undefined}
      capturedFiles={capturedSession ? CAPTURED_FILES : undefined}
      capturedProjectName={capturedSession ? "Quick Tasks" : undefined}
      capturedDoneCollapsed={capturedSession ? false : undefined}
      capturedFlatTasks={Boolean(capturedSession)}
    >
      <ChatView
        conversationId={conversationId}
        taskTitle={capturedSession?.title ?? ""}
        topbarSkill={capturedSession?.skill ?? skill}
        capturedSession={capturedSession}
      />
    </BioAgentShell>
  );
}
