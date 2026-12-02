"use client";

/**
 * 设置 → Projects（对齐上游 /settings?section=projects，2026-12-02 截图 + 官方文档）。
 *
 * 两种状态，和上游一致：
 *   1. **清单**：一行一个项目 = 图标 + 标题（默认项目带 Default 徽标）+ 副标题
 *      （项目描述，没描述时 `No project context configured`）+ 右 chevron。
 *   2. **详情**（`&project=<id>`）：项目标题下面是三块设置
 *      —— Project context / Custom instructions / Auto attached Skills。
 *      三块都是自动保存，页脚一句「建任务时快照，只影响新任务」。
 *
 * 为什么详情留在 `/settings` 里而不是跳到 `/projects/:id/settings`：上游是
 * 「Settings → Projects → 选中项目」，左边栏不动；而且我方那个路径已经是
 * 「分享项目」页（`ProjectSharingView`），跳过去会串味。
 *
 * 三块的顺序与文案口径：`docs.biomni.phylo.bio/features/projects#project-settings`。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronRight, Folder, Loader2, Plus, Search, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { authHeaders } from "@/lib/client-auth";
import { SettingsCard } from "@/components/workbench/biomni/SettingsLayout";
import { useProjects } from "@/lib/hooks/use-projects";

type ProjectDetail = {
  id: string;
  name: string;
  description: string;
  workspaceAccess: string;
  context: string;
  customInstructions: string[];
  autoSkillSlugs: string[];
};

type SkillOption = { slug: string; name: string; category?: string; description?: string };

type SaveStatus = "idle" | "saving" | "saved" | "error";

export function ProjectsSettingsPanel({ projectId }: { projectId?: string }) {
  if (projectId) return <ProjectSettingsDetail projectId={projectId} />;
  return <ProjectsList />;
}

/* ------------------------------ 清单 ------------------------------ */

function ProjectsList() {
  const router = useRouter();
  const { locale, t } = useI18n();
  const { projects, defaultProjectId, loading, error } = useProjects();

  return (
    <SettingsCard title={t("settings.projects")} description={t("settings.projectsIntro")}>
      {loading ? (
        <p className="text-sm text-muted-foreground">{locale === "en" ? "Loading…" : "加载中…"}</p>
      ) : error ? (
        <p className="text-sm text-destructive">
          {locale === "en" ? "Could not load projects." : "项目列表加载失败。"}
        </p>
      ) : projects.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {locale === "en" ? "No projects yet." : "还没有项目。"}
        </p>
      ) : (
        <div className="overflow-hidden rounded-md border border-border">
          {projects.map((project, index) => {
            const isDefault = project.id === defaultProjectId;
            const description = project.description?.trim();
            return (
              <button
                key={project.id}
                type="button"
                data-testid="settings-project-row"
                onClick={() =>
                  router.push(
                    `/settings?section=projects&project=${encodeURIComponent(project.id)}`,
                  )
                }
                className={cn(
                  "flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none",
                  index > 0 && "border-t border-border",
                )}
              >
                <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                  <Folder className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-medium">{project.name}</span>
                    {isDefault ? (
                      <span className="flex-shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {t("settings.projectDefault")}
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {description || t("settings.projectNoContext")}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
              </button>
            );
          })}
        </div>
      )}
    </SettingsCard>
  );
}

/* ------------------------------ 详情 ------------------------------ */

function ProjectSettingsDetail({ projectId }: { projectId: string }) {
  const router = useRouter();
  const { locale, t } = useI18n();
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [context, setContext] = useState("");
  const [instructions, setInstructions] = useState<string[]>([]);
  const [skillSlugs, setSkillSlugs] = useState<string[]>([]);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [pickerOpen, setPickerOpen] = useState(false);

  /** 首屏加载完成前不触发自动保存，否则会把空值写回去。 */
  const hydrated = useRef(false);
  const contextTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
          headers: authHeaders(),
          cache: "no-store",
        });
        if (!response.ok) throw new Error("load failed");
        const body = (await response.json()) as { project?: Partial<ProjectDetail> };
        if (!alive || !body.project) throw new Error("load failed");
        const next: ProjectDetail = {
          id: body.project.id ?? projectId,
          name: body.project.name ?? "",
          description: body.project.description ?? "",
          workspaceAccess: body.project.workspaceAccess ?? "",
          context: body.project.context ?? "",
          customInstructions: Array.isArray(body.project.customInstructions) ? body.project.customInstructions : [],
          autoSkillSlugs: Array.isArray(body.project.autoSkillSlugs) ? body.project.autoSkillSlugs : [],
        };
        setDetail(next);
        setContext(next.context);
        setInstructions(next.customInstructions);
        setSkillSlugs(next.autoSkillSlugs);
        hydrated.current = true;
      } catch {
        if (alive) setLoadError(true);
      }
    })();
    return () => {
      alive = false;
      if (contextTimer.current) clearTimeout(contextTimer.current);
    };
  }, [projectId]);

  /**
   * 一次只发一个字段：三块各自自动保存，谁也不知道别人改了什么，
   * 全量 PUT 会把并发编辑的另外两块覆盖掉。
   */
  const save = useCallback(
    async (patch: Record<string, unknown>) => {
      setStatus("saving");
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify(patch),
        });
        setStatus(response.ok ? "saved" : "error");
      } catch {
        setStatus("error");
      }
    },
    [projectId],
  );

  /** 输入框里的改动：停手 700ms 再发，避免每敲一个字符一次 PATCH。 */
  const queueContextSave = useCallback(
    (value: string) => {
      if (!hydrated.current) return;
      if (contextTimer.current) clearTimeout(contextTimer.current);
      contextTimer.current = setTimeout(() => {
        void save({ context: value });
      }, 700);
    },
    [save],
  );

  const updateInstruction = useCallback(
    (index: number, value: string) => {
      setInstructions((prev) => {
        const next = prev.map((item, i) => (i === index ? value : item));
        return next;
      });
    },
    [],
  );

  const commitInstructions = useCallback(
    (next: string[]) => {
      setInstructions(next);
      void save({ customInstructions: next });
    },
    [save],
  );

  /**
   * 勾选/取消勾选一个技能。先把新数组算出来再发请求 —— 不能在 setState 的
   * updater 里发请求，React 严格模式下 updater 会被调用两次，等于打两次 PATCH。
   */
  const toggleSkill = useCallback(
    (slug: string) => {
      const next = skillSlugs.includes(slug)
        ? skillSlugs.filter((item) => item !== slug)
        : [...skillSlugs, slug];
      setSkillSlugs(next);
      void save({ autoSkillSlugs: next });
    },
    [save, skillSlugs],
  );

  const backToList = () => router.push("/settings?section=projects");

  if (loadError) {
    return (
      <SettingsCard title={t("settings.projects")}>
        <div className="flex items-center gap-3">
          <p className="text-sm text-destructive">
            {locale === "en" ? "Could not load this project." : "项目加载失败。"}
          </p>
          <button type="button" onClick={backToList} className="text-sm underline underline-offset-2">
            {t("settings.projectBack")}
          </button>
        </div>
      </SettingsCard>
    );
  }

  if (!detail) {
    return (
      <SettingsCard title={t("settings.projects")}>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {locale === "en" ? "Loading…" : "加载中…"}
        </p>
      </SettingsCard>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={backToList}
          aria-label={t("settings.projectBack")}
          className="-ml-1 mt-0.5 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold tracking-tight">{detail.name}</h2>
          {detail.description.trim() ? (
            <p className="mt-1 text-sm text-muted-foreground">{detail.description}</p>
          ) : null}
        </div>
        <SaveIndicator status={status} />
      </div>

      {/* ① Project context */}
      <SettingsCard
        title={t("settings.projectContext")}
        description={t("settings.projectContextHint")}
      >
        <textarea
          data-testid="project-context-input"
          value={context}
          onChange={(event) => {
            setContext(event.target.value);
            queueContextSave(event.target.value);
          }}
          onBlur={() => {
            if (contextTimer.current) clearTimeout(contextTimer.current);
            if (hydrated.current) void save({ context });
          }}
          rows={6}
          placeholder={t("settings.projectContextPlaceholder")}
          className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </SettingsCard>

      {/* ② Custom instructions（有序） */}
      <SettingsCard
        title={t("settings.projectInstructions")}
        description={t("settings.projectInstructionsHint")}
      >
        {instructions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("settings.projectInstructionsEmpty")}</p>
        ) : (
          <ol className="space-y-2">
            {instructions.map((instruction, index) => (
              <li key={index} className="flex items-center gap-2">
                <span className="w-5 flex-shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {index + 1}
                </span>
                <input
                  data-testid="project-instruction-input"
                  value={instruction}
                  onChange={(event) => updateInstruction(index, event.target.value)}
                  onBlur={() => void save({ customInstructions: instructions })}
                  placeholder={t("settings.projectInstructionPlaceholder")}
                  className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
                <button
                  type="button"
                  onClick={() => commitInstructions(instructions.filter((_, i) => i !== index))}
                  aria-label={locale === "en" ? "Remove instruction" : "删除指令"}
                  className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ol>
        )}
        <button
          type="button"
          onClick={() => commitInstructions([...instructions, ""])}
          className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-sm transition-colors hover:bg-muted"
        >
          <Plus className="h-3.5 w-3.5" />
          {t("settings.projectAddInstruction")}
        </button>
      </SettingsCard>

      {/* ③ Auto attached skills（有序） */}
      <SettingsCard
        title={t("settings.projectAutoSkills")}
        description={t("settings.projectAutoSkillsHint")}
      >
        {skillSlugs.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("settings.projectAutoSkillsEmpty")}</p>
        ) : (
          <ul className="space-y-1.5">
            {skillSlugs.map((slug) => (
              <li
                key={slug}
                className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2"
              >
                <span className="truncate font-mono text-sm">{slug}</span>
                <button
                  type="button"
                  onClick={() => toggleSkill(slug)}
                  aria-label={locale === "en" ? "Remove skill" : "移除技能"}
                  className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          data-testid="project-add-skill"
          onClick={() => setPickerOpen(true)}
          className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-sm transition-colors hover:bg-muted"
        >
          <Plus className="h-3.5 w-3.5" />
          {t("settings.projectAddAutoSkill")}
        </button>
        {pickerOpen ? (
          <SkillPicker
            selected={skillSlugs}
            onToggle={toggleSkill}
            onClose={() => setPickerOpen(false)}
          />
        ) : null}
      </SettingsCard>

      <p className="px-1 text-xs leading-relaxed text-muted-foreground">
        {t("settings.projectSnapshotNote")}
      </p>
    </div>
  );
}

function SaveIndicator({ status }: { status: SaveStatus }) {
  const { t } = useI18n();
  if (status === "idle") return null;
  return (
    <span
      data-testid="project-save-status"
      className={cn(
        "ml-auto flex flex-shrink-0 items-center gap-1.5 text-xs",
        status === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {status === "saving" ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
      {status === "saving"
        ? t("settings.projectSaving")
        : status === "saved"
          ? t("settings.projectSaved")
          : t("settings.projectSaveFailed")}
    </span>
  );
}

/** 技能选择器：数据源与任务页的「技能」芯片同一个接口（`/api/skills`）。 */
function SkillPicker({
  selected,
  onToggle,
  onClose,
}: {
  selected: string[];
  onToggle: (slug: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<SkillOption[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const response = await fetch("/api/skills?scope=all", { headers: authHeaders() });
        const body = (await response.json().catch(() => null)) as { skills?: SkillOption[] } | null;
        if (!alive) return;
        setOptions(Array.isArray(body?.skills) ? body!.skills : []);
      } catch {
        if (alive) setOptions([]);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter((skill) =>
      [skill.slug, skill.name, skill.category ?? "", skill.description ?? ""]
        .join("\n")
        .toLowerCase()
        .includes(needle),
    );
  }, [options, query]);

  return (
    <div className="mt-3 overflow-hidden rounded-md border border-border">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Search className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("settings.projectSkillSearch")}
          className="min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label={t("settings.projectBack")}
          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="max-h-64 overflow-y-auto">
        {loading ? (
          <p className="px-3 py-3 text-xs text-muted-foreground">…</p>
        ) : filtered.length === 0 ? (
          <p className="px-3 py-3 text-xs text-muted-foreground">{t("settings.projectSkillsEmpty")}</p>
        ) : (
          filtered.map((skill) => {
            const checked = selected.includes(skill.slug);
            return (
              <button
                key={skill.slug}
                type="button"
                onClick={() => onToggle(skill.slug)}
                className={cn(
                  "flex w-full items-center gap-2 border-t border-border/60 px-3 py-2 text-left text-sm transition-colors first:border-t-0 hover:bg-muted/40",
                  checked && "bg-muted/60",
                )}
              >
                <span
                  className={cn(
                    "flex h-4 w-4 flex-shrink-0 items-center justify-center rounded border",
                    checked ? "border-primary bg-primary text-primary-foreground" : "border-input",
                  )}
                >
                  {checked ? <span className="text-[10px] leading-none">✓</span> : null}
                </span>
                <span className="min-w-0 flex-1 truncate">{skill.name || skill.slug}</span>
                <span className="flex-shrink-0 font-mono text-[10px] text-muted-foreground">
                  {skill.slug}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
