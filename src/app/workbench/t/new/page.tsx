import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { ChatView } from "@/components/workbench/biomni/BiomniWorkbench";
import { DRAFT_CONVERSATION_ID } from "@/components/workbench/biomni/task/draft";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";
import { readCapabilities } from "@/lib/runtime/capabilities";
import { buildFeatures, evaluateRuntimeFlags, flagEnabled } from "@/lib/flags";
import { readLocale } from "@/lib/i18n/server";

export const metadata: Metadata = {
  title: { absolute: "新建任务" },
  robots: { index: false, follow: false },
};

/**
 * 首轮的落点。
 *
 * 新建页点了发送就跳到这里，此时还没有 conversationId：页面先按空会话开工，
 * `ChatView` 从 sessionStorage 取出这一轮并用 SSE 发给服务端，服务端在建会话后
 * 于 `done` 帧回传 id，客户端随即 `replace` 成 `/workbench/t/<id>`。好处是
 * 跳转不等 agent 跑完，用户立刻能看到三面板和「分析中…」。
 *
 * `new` 是静态段，优先于同级的 `[id]`，不会被当成会话 id 解析。
 */
export default async function TaskDraftPage({ searchParams }: { searchParams: Promise<{ projectId?: string }> }) {
  const { projectId } = await searchParams;
  const locale = await readLocale();
  const capabilities = readCapabilities();
  const features = buildFeatures();
  const agentSwarmEnabled = flagEnabled(evaluateRuntimeFlags().flags, "agent-swarm");
  return (
    <BioAgentShell
      activeRail="projects"
      selectedProjectId={projectId}
      agentSwarmEnabled={agentSwarmEnabled}
      compactSidebarOnMobile
    >
      <ChatView
        conversationId={DRAFT_CONVERSATION_ID}
        taskTitle={locale === "en" ? "New task" : "新建任务"}
        biomniGate={a1GateMode() === "biomni"}
        sessionDetailSource={capabilities.sessionDetailSource}
        drawMolecule={capabilities.drawMolecule}
        showSubagentTrace={capabilities.subagentTrace}
        showModelSelector={features.showModelSelector}
        agentSwarmEnabled={agentSwarmEnabled}
      />
    </BioAgentShell>
  );
}
