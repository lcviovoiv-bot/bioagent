import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { AtlasView } from "@/components/workbench/biomni/AtlasView";

export default async function AtlasPage({ params }: { params: Promise<{ appId: string }> }) {
  const { appId } = await params;
  return <BioAgentShell activeRail="projects"><AtlasView appId={appId} /></BioAgentShell>;
}
