/**
 * 项目设置三块（对齐上游 Project settings）的解码与校验。
 *
 * 上游 `docs.biomni.phylo.bio/features/projects` →「Project settings」定义：
 *  - **Project context**：每个新任务都该知道的长效事实（研究/物种/检测/队列/数据约定）；
 *  - **Custom instructions**：项目专属的回答或工作流要求，**有序**；
 *  - **Auto attached Skills**：附在每个新任务首条消息上的技能，**有序**；
 *  - 「Project settings are captured when a task is created.」——快照语义只影响新任务。
 *
 * 存储形态（见 prisma/sql/20261202_project_settings_additive.sql）：
 * context 是 TEXT，另外两块是**保序 JSON 字符串数组**——上游是有序列表，单个文本块
 * 表达不了顺序，所以这里不用 `\n` 拼接。
 *
 * 本文件只做纯函数，服务端路由与客户端面板共用同一套上限/清洗规则，避免两边判断漂移。
 */

export const PROJECT_CONTEXT_MAX = 8000;
export const PROJECT_INSTRUCTION_MAX = 2000;
export const PROJECT_INSTRUCTION_COUNT_MAX = 20;
export const PROJECT_AUTO_SKILL_COUNT_MAX = 30;

/** 与 `Conversation.skill` 同一套 slug 形态（小写字母数字，允许 `._-`）。 */
const SKILL_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,119}$/;

export type ProjectSettings = {
  context: string;
  customInstructions: string[];
  autoSkillSlugs: string[];
};

export type ProjectSettingsRow = {
  context?: string | null;
  customInstructions?: string | null;
  autoSkillSlugs?: string | null;
};

/** 解 JSON 字符串数组：坏值一律降级成空数组，绝不把半截 JSON 抛到界面上。 */
export function decodeStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

export function decodeProjectSettings(row: ProjectSettingsRow): ProjectSettings {
  return {
    context: typeof row.context === "string" ? row.context : "",
    customInstructions: decodeStringArray(row.customInstructions),
    autoSkillSlugs: decodeStringArray(row.autoSkillSlugs),
  };
}

export type ProjectSettingsPatch = Partial<ProjectSettings>;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** context：保留换行，只去掉行尾空格与首尾空行；超长直接拒绝而不是悄悄截断。 */
export function parseContext(raw: unknown): ParseResult<string> {
  if (typeof raw !== "string") return { ok: false, error: "context_invalid" };
  const value = raw.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();
  if (value.length > PROJECT_CONTEXT_MAX) return { ok: false, error: "context_too_long" };
  return { ok: true, value };
}

/**
 * 指令列表：空行（含只有空白的行）直接丢弃——上游是"有序列表"，列表里放一条空
 * 指令既没有语义也会让界面出现一条看不见的 row。
 */
export function parseInstructions(raw: unknown): ParseResult<string[]> {
  if (!Array.isArray(raw)) return { ok: false, error: "instructions_invalid" };
  const values: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return { ok: false, error: "instructions_invalid" };
    const value = item.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();
    if (!value) continue;
    if (value.length > PROJECT_INSTRUCTION_MAX) return { ok: false, error: "instruction_too_long" };
    values.push(value);
  }
  if (values.length > PROJECT_INSTRUCTION_COUNT_MAX) return { ok: false, error: "instructions_too_many" };
  return { ok: true, value: values };
}

/** 技能 slug 列表：去重保序（重复附加同一个技能没有意义）。 */
export function parseAutoSkillSlugs(raw: unknown): ParseResult<string[]> {
  if (!Array.isArray(raw)) return { ok: false, error: "skills_invalid" };
  const seen = new Set<string>();
  const values: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return { ok: false, error: "skills_invalid" };
    const slug = item.trim().toLowerCase();
    if (!SKILL_SLUG_RE.test(slug)) return { ok: false, error: "skill_slug_invalid" };
    if (seen.has(slug)) continue;
    seen.add(slug);
    values.push(slug);
  }
  if (values.length > PROJECT_AUTO_SKILL_COUNT_MAX) return { ok: false, error: "skills_too_many" };
  return { ok: true, value: values };
}

/**
 * 把 PATCH body 里出现的字段逐个校验。没出现的字段不进结果——设置页是三块各自
 * 自动保存，任何一块保存都不能把另外两块覆盖成空值。
 */
export function parseProjectSettingsPatch(body: unknown): ParseResult<ProjectSettingsPatch> {
  if (!body || typeof body !== "object") return { ok: false, error: "body_invalid" };
  const source = body as Record<string, unknown>;
  const patch: ProjectSettingsPatch = {};
  if (source.context !== undefined) {
    const parsed = parseContext(source.context);
    if (!parsed.ok) return parsed;
    patch.context = parsed.value;
  }
  if (source.customInstructions !== undefined) {
    const parsed = parseInstructions(source.customInstructions);
    if (!parsed.ok) return parsed;
    patch.customInstructions = parsed.value;
  }
  if (source.autoSkillSlugs !== undefined) {
    const parsed = parseAutoSkillSlugs(source.autoSkillSlugs);
    if (!parsed.ok) return parsed;
    patch.autoSkillSlugs = parsed.value;
  }
  return { ok: true, value: patch };
}

/** 写库形态：数组一律 JSON.stringify，保证列内容与解码器对称。 */
export function encodeProjectSettings(patch: ProjectSettingsPatch): {
  context?: string;
  customInstructions?: string;
  autoSkillSlugs?: string;
} {
  const data: { context?: string; customInstructions?: string; autoSkillSlugs?: string } = {};
  if (patch.context !== undefined) data.context = patch.context;
  if (patch.customInstructions !== undefined) data.customInstructions = JSON.stringify(patch.customInstructions);
  if (patch.autoSkillSlugs !== undefined) data.autoSkillSlugs = JSON.stringify(patch.autoSkillSlugs);
  return data;
}
