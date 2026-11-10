"use client";

import { useEffect, useState } from "react";
import { notFound } from "next/navigation";

import { SkillDetailView } from "./SkillDetailView";
import { SkillLoading } from "./SkillLoading";
import { skillCopyToMeta } from "@/lib/biomni/skill-copies";
import { useSkillCopies } from "@/lib/biomni/use-skill-copies";

/**
 * Client gate for forked skills that live only in localStorage.
 * Catalog skills are rendered by the server page; unknown slugs wait
 * until storage hydrates, then show the copy or a 404.
 */
export function SkillCopyDetail({ id }: { id: string }) {
  const copies = useSkillCopies();
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    setHydrated(true);
  }, []);
  if (!hydrated) return <SkillLoading />;
  const copy = copies.find((item) => item.id === id);
  if (!copy) notFound();
  return (
    <SkillDetailView
      skill={skillCopyToMeta(copy)}
      markdown={copy.markdown}
      canFork={false}
      forkedFromSkillId={copy.forked_from_skill_id}
    />
  );
}
