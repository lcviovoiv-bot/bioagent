"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2 } from "lucide-react";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SKILL_CATEGORIES } from "@/lib/biomni/skills-index";
import { categoryZh } from "@/lib/biomni/skills-i18n";
import { useI18n } from "@/lib/i18n";

/* /skills/new —— 新建自己的技能；提交成功后直接进详情页。 */

interface CreatedSkill {
  id: string;
  slug: string;
}

export default function NewSkillPage() {
  const router = useRouter();
  const { locale } = useI18n();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("General");
  const [tags, setTags] = useState("");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    if (!name.trim()) {
      setError(locale === "en" ? "Name is required." : "名称不能为空");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/skills", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          category,
          tags: tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
          prompt: prompt.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; skill?: CreatedSkill };
      if (!res.ok || !data.skill) {
        setError(
          data.error ??
            (res.status === 401
              ? locale === "en" ? "Please sign in first." : "请先登录后再创建技能。"
              : locale === "en" ? "Create failed." : "创建失败，请稍后重试。"),
        );
        return;
      }
      router.push(`/skills/${data.skill.id}`);
      router.refresh();
    } catch {
      setError(locale === "en" ? "Create failed." : "创建失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  };

  const field =
    "w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
  const label = "mb-1.5 block text-xs uppercase tracking-[0.14em] text-muted-foreground";

  return (
    <BioAgentShell activeRail="skills" compactSidebarOnMobile hideSidebar>
      <div className="h-full min-h-0 overflow-y-auto bg-background">
        <div className="mx-auto w-full max-w-3xl px-5 py-8 sm:px-8">
          <Link
            href="/skills"
            className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            {locale === "en" ? "Back to Skills" : "返回技能中心"}
          </Link>

          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
            {locale === "en" ? "Skill Hub" : "技能中心"}
          </span>
          <h1 className="mb-8 text-[30px] font-normal leading-tight">
            {locale === "en" ? "New skill" : "新建技能"}
          </h1>

          <form onSubmit={submit} className="space-y-5">
            <div>
              <label className={label} htmlFor="skill-name">
                {locale === "en" ? "Name" : "名称"}
              </label>
              <input
                id="skill-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={locale === "en" ? "e.g. bulk-rnaseq-qc" : "例如：bulk-rnaseq-qc"}
                className={field}
                required
              />
            </div>

            <div>
              <label className={label} htmlFor="skill-description">
                {locale === "en" ? "Description" : "描述"}
              </label>
              <textarea
                id="skill-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder={
                  locale === "en"
                    ? "When should this skill be used, and what does it produce?"
                    : "说明什么时候用这个技能，它会产出什么。"
                }
                className={field}
              />
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label className={label} htmlFor="skill-category">
                  {locale === "en" ? "Category" : "分类"}
                </label>
                <select
                  id="skill-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className={field}
                >
                  {SKILL_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {locale === "en" ? c : categoryZh(c)}
                    </option>
                  ))}
                  <option value="General">{locale === "en" ? "General" : categoryZh("General")}</option>
                </select>
              </div>
              <div>
                <label className={label} htmlFor="skill-tags">
                  {locale === "en" ? "Tags (comma separated)" : "标签（逗号分隔）"}
                </label>
                <input
                  id="skill-tags"
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder={locale === "en" ? "rnaseq, qc, fastq" : "rnaseq, 质控, fastq"}
                  className={field}
                />
              </div>
            </div>

            <div>
              <label className={label} htmlFor="skill-prompt">
                {locale === "en" ? "Prompt / SKILL.md body" : "提示词 / SKILL.md 正文"}
              </label>
              <textarea
                id="skill-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={10}
                placeholder={
                  locale === "en"
                    ? "Steps, inputs, outputs, and constraints for this skill."
                    : "写清步骤、输入、输出与约束。"
                }
                className={`${field} font-mono`}
              />
            </div>

            {error ? (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {error}
              </div>
            ) : null}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-md border border-[#D3E2FF] bg-[#DBE7FE] px-6 py-2.5 text-sm font-medium text-[#0F1115] transition-colors hover:bg-[#C7D7FF] disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {locale === "en" ? "Create skill" : "创建技能"}
              </button>
              <Link
                href="/skills"
                className="rounded-md px-4 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted"
              >
                {locale === "en" ? "Cancel" : "取消"}
              </Link>
            </div>
          </form>
        </div>
      </div>
    </BioAgentShell>
  );
}
