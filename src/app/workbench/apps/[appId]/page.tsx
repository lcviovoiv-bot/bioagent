import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { AtlasView } from "@/components/workbench/biomni/AtlasView";
import "@/components/workbench/biomni/atlas/atlas-app.css";
import "@/components/workbench/biomni/atlas/mjff-app.css";

export const metadata: Metadata = {
  title: { absolute: "应用" },
  robots: { index: false, follow: false },
};

export default async function AtlasPage({ params }: { params: Promise<{ appId: string }> }) {
  const { appId } = await params;
  return <BioAgentShell activeRail="projects"><AtlasView appId={appId} /></BioAgentShell>;
}
