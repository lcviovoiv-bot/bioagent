import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SkillDetailView } from "@/components/workbench/biomni/SkillDetailView";
import { getBioAgentSkillMeta, type BioAgentSkillMeta } from "@/lib/biomni/skills-index";
import { getSkillMarkdown } from "@/lib/biomni/skills-content";
import { adaptSkillBranding, SKILL_BRANDING_NOTICE } from "@/lib/biomni/skill-branding";
import { ALIASES, legacySkillSlug, skillDisplayName } from "@/lib/biomni/skills-i18n";
import { parseSkillBody } from "@/lib/skills/service";
import { prisma } from "@/lib/db";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const key = decodeURIComponent(id);
  const skill = getBioAgentSkillMeta(key);
  return {
    title: { absolute: skill ? `${skill.name} · Skills` : "Skills" },
    robots: { index: false, follow: false },
  };
}

/** 详情页按 id（自己的技能）或 slug（官方目录）取行；没有库时退回静态抓取数据。 */
async function loadSkillRow(key: string) {
  try {
    const byId = await prisma.skill.findUnique({ where: { id: key } });
    if (byId) return byId;
    return await prisma.skill.findFirst({ where: { scope: "official", slug: key } });
  } catch {
    return null;
  }
}

export default async function SkillDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const key = decodeURIComponent(id);

  // 旧 slug → 规范 slug 的永久重定向（Next 用 308 表达 301 的永久语义）。
  const aliasTarget = ALIASES[key];
  if (aliasTarget) permanentRedirect(`/skills/${aliasTarget}`);

  const row = await loadSkillRow(key);
  const legacy = legacySkillSlug(key);
  const meta: BioAgentSkillMeta | undefined =
    getBioAgentSkillMeta(key) ?? (legacy ? getBioAgentSkillMeta(legacy) : undefined);

  if (!row && !meta) notFound();

  const parsed = row ? parseSkillBody(row.body) : null;
  const dbSkill = row
    ? {
        id: row.id,
        scope: row.scope,
        slug: row.slug,
        name: row.name,
        description: row.description,
        category: row.category,
        tags: parsed?.tags ?? [],
        prompt: parsed?.prompt ?? "",
        readOnly: row.scope !== "mine",
      }
    : null;

  const catalogMeta: BioAgentSkillMeta = meta ?? {
    id: key,
    name: row?.name ?? key,
    category: row?.category ?? "General",
    description: row?.description ?? "",
    updated: "",
    enabled: row?.enabled ?? true,
  };

  // mine 的正文就是用户写的提示词；官方仍读抓取快照，正文更完整。
  const mineMarkdown = row && row.scope === "mine" ? parsed?.prompt ?? "" : "";
  const adapted = adaptSkillBranding(
    mineMarkdown || (catalogMeta.detailId ? getSkillMarkdown(catalogMeta.detailId) : ""),
  );

  return (
    <BioAgentShell activeRail="skills" hideSidebar>
      <SkillDetailView
        skill={{ ...catalogMeta, name: skillDisplayName(catalogMeta.id, catalogMeta.name) }}
        markdown={adapted.markdown}
        brandingNotice={adapted.adapted ? SKILL_BRANDING_NOTICE : undefined}
        dbSkill={dbSkill}
      />
    </BioAgentShell>
  );
}
