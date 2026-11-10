import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SkillDetailView } from "@/components/workbench/biomni/SkillDetailView";
import { SkillCopyDetail } from "@/components/workbench/biomni/SkillCopyDetail";
import { getBioAgentSkillMeta } from "@/lib/biomni/skills-index";
import { getSkillMarkdown } from "@/lib/biomni/skills-content";
import { adaptSkillBranding, SKILL_BRANDING_NOTICE } from "@/lib/biomni/skill-branding";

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
  if (!skill) {
    return (
      <BioAgentShell activeRail="skills" hideSidebar>
        <SkillCopyDetail id={key} />
      </BioAgentShell>
    );
  }
  const adapted = adaptSkillBranding(skill.detailId ? getSkillMarkdown(skill.detailId) : "");
  return (
    <BioAgentShell activeRail="skills" hideSidebar>
      <SkillDetailView
        skill={skill}
        markdown={adapted.markdown}
        brandingNotice={adapted.adapted ? SKILL_BRANDING_NOTICE : undefined}
      />
    </BioAgentShell>
  );
}
