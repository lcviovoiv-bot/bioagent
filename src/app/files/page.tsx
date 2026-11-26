import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { notFound } from "next/navigation";
import { FilesView } from "@/components/workbench/biomni/FilesView";
import { readCapabilities } from "@/lib/runtime/capabilities";

export const metadata: Metadata = {
  title: { absolute: "云盘" },
  robots: { index: false, follow: false },
};

export default async function FilesPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; projectId?: string }>;
}) {
  const { projectId } = await searchParams;
  if (!readCapabilities().cloudStorage) notFound();
  return (
    <BioAgentShell key={projectId} activeRail="projects" selectedProjectId={projectId}>
      <FilesView />
    </BioAgentShell>
  );
}
