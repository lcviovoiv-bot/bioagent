import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { ChatView } from "@/components/workbench/biomni/BiomniWorkbench";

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
  return (
    <BioAgentShell activeRail="projects" compactSidebarOnMobile>
      <ChatView conversationId={decodeURIComponent(id)} taskTitle="" topbarSkill={skill} />
    </BioAgentShell>
  );
}
