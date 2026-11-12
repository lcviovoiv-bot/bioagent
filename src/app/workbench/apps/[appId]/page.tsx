import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { readCapabilities } from "@/lib/runtime/capabilities";
import { AtlasView } from "@/components/workbench/biomni/AtlasView";
import { ChatTopbar } from "@/components/workbench/biomni/shell";
import { readLocale } from "@/lib/i18n/server";
import "@/components/workbench/biomni/atlas/atlas-app.css";
import "@/components/workbench/biomni/atlas/mjff-app.css";

export const metadata: Metadata = {
  title: { absolute: "应用" },
  robots: { index: false, follow: false },
};

/**
 * App page chrome matches the captured Biomni app page: the top bar reads
 * "Quick Tasks / Untitled Session" with the share / Transfer / layout actions.
 * App content itself lives in AtlasView; do not translate it.
 */
export default async function AtlasPage({ params }: { params: Promise<{ appId: string }> }) {
  const { appId } = await params;
  if (!readCapabilities().apps) notFound();
  const locale = await readLocale();
  return (
    <BioAgentShell activeRail="projects">
      <div className="flex h-full min-h-0 flex-col">
        <ChatTopbar
          projectName={locale === "en" ? "Quick Tasks" : "快捷任务"}
          taskTitle={locale === "en" ? "Untitled Session" : "未命名会话"}
        />
        <div className="min-h-0 flex-1 overflow-hidden">
          <AtlasView appId={appId} autoModeAvailable={readCapabilities().autoMode} />
        </div>
      </div>
    </BioAgentShell>
  );
}
