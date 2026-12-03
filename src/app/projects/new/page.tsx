import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, resolveUserIdFromToken } from "@/lib/auth";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { CreateProjectView } from "@/components/workbench/biomni/CreateProjectView";

export const metadata: Metadata = {
  title: { absolute: "新建项目 · BioAgent" },
  robots: { index: false, follow: false },
};

export default async function ProjectsNewPage() {
  const userId = await resolveUserIdFromToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!userId) {
    redirect("/login?next=/projects/new");
  }
  return (
    <BioAgentShell activeRail="projects" variant="picker">
      <CreateProjectView />
    </BioAgentShell>
  );
}
