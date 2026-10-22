import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SkillDetailView } from "@/components/workbench/biomni/SkillDetailView";
import { getBioAgentSkillMeta } from "@/lib/biomni/skills-index";
import { getSkillMarkdown } from "@/lib/biomni/skills-content";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const skill = getBioAgentSkillMeta(decodeURIComponent(id));
  return {
    title: { absolute: skill ? `${skill.name} · Skills` : "Skills" },
    robots: { index: false, follow: false },
  };
}

export default async function SkillDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const key = decodeURIComponent(id);
  const skill = getBioAgentSkillMeta(key);
  if (!skill) notFound();
  return (
    <BioAgentShell activeRail="skills">
      <SkillDetailView
        skill={skill}
        markdown={skill.detailId ? getSkillMarkdown(skill.detailId) : ""}
      />
    </BioAgentShell>
  );
}
