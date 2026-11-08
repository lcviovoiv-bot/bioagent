import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { FilesView } from "@/components/workbench/biomni/FilesView";

export const metadata: Metadata = {
  title: { absolute: "云盘" },
  robots: { index: false, follow: false },
};

export default async function FilesPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const { view } = await searchParams;
  return (
    <BioAgentShell activeRail="projects" hideSidebar={view !== "published"}>
      <FilesView />
    </BioAgentShell>
  );
}
