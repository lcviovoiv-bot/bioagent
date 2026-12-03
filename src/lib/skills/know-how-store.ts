/**
 * Know-How 技能包的落盘层：官方目录只读 + 用户覆盖层可写。
 *
 * 两个根：
 * - **官方**：`public/skill-files/<id>.json`，101 个文件，进程内只读。根目录按
 *   `BIOMNI_KNOWHOW_ROOT` → `BIOMNI_KERNEL_SKILL_FILES_ROOT` → `<cwd>/public/skill-files`
 *   的顺序解析。后一个变量是 A02 的 kernel 侧已经在用的那个，故意复用：部署时
 *   只需要钉一个环境变量，两套读取路径就指向同一份文件，不会出现「网页能看到
 *   技能、kernel 落不了盘」的错位。
 * - **覆盖层**：`BIOMNI_KNOWHOW_STORE_DIR`（默认 `<cwd>/data/know-how`），存放
 *   导入／fork／改状态后的技能包，均为新形态 `KnowHowDocument` 的单文件 JSON。
 *
 * 为什么覆盖层不是 Prisma：`prisma/schema.prisma` 本轮不改（草案在
 * `prisma/migrations-draft/A09.prisma.snippet`），而 `Skill.filesJson` 的既有语义
 * 是「包节点数组」，拿它存整包正文会把两套真值搅在一起。所以写面先落在文件系统
 * 上，接口按「可替换的 store」切分，迁移时只需换一个实现。
 *
 * 错误口径：读路径缺文件返回 `null`（404），读路径 JSON 坏返回 `invalid` 状态让
 * 路由如实回 500，不把坏包当空包 —— 静默降级会让 101 校验形同虚设。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseKnowHowDocument,
  serializeKnowHowDocument,
  summarize,
  type KnowHowDocument,
  type KnowHowSummary,
} from "./know-how";

export const OFFICIAL_ROOT_ENV = "BIOMNI_KNOWHOW_ROOT";
export const KERNEL_ROOT_ENV = "BIOMNI_KERNEL_SKILL_FILES_ROOT";
export const STORE_DIR_ENV = "BIOMNI_KNOWHOW_STORE_DIR";

export function officialRoot(): string {
  const configured = (process.env[OFFICIAL_ROOT_ENV] || "").trim();
  if (configured) return configured;
  const kernel = (process.env[KERNEL_ROOT_ENV] || "").trim();
  if (kernel) return kernel;
  return join(process.cwd(), "public", "skill-files");
}

export function storeDir(): string {
  const configured = (process.env[STORE_DIR_ENV] || "").trim();
  if (configured) return configured;
  return join(process.cwd(), "data", "know-how");
}

export function officialPackagePath(id: string): string {
  return join(officialRoot(), `${id}.json`);
}

export function overlayPackagePath(id: string): string {
  return join(storeDir(), `${id}.json`);
}

export function officialSkillIds(): string[] {
  const root = officialRoot();
  if (!existsSync(root)) return [];
  try {
    return readdirSync(root)
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -".json".length))
      .sort();
  } catch {
    return [];
  }
}

export function overlaySkillIds(): string[] {
  const root = storeDir();
  if (!existsSync(root)) return [];
  try {
    return readdirSync(root)
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -".json".length))
      .sort();
  } catch {
    return [];
  }
}

export interface LoadedSkill {
  document: KnowHowDocument;
  source: "official" | "overlay";
  path: string;
  warnings: string[];
}

export type LoadFailure = { ok: false; reason: "not_found" | "invalid" | "unreadable"; message: string };

/**
 * 单个技能：覆盖层优先（用户 fork／导入后的版本必须盖过官方同名包），
 * 其次官方目录。
 */
export function loadSkill(id: string): { ok: true; skill: LoadedSkill } | LoadFailure {
  for (const [source, path, defaultStatus] of [
    ["overlay", overlayPackagePath(id), "private"],
    ["official", officialPackagePath(id), "published"],
  ] as const) {
    if (!existsSync(path)) continue;
    let text: string;
    try {
      text = readFileSync(path, "utf-8");
    } catch {
      return { ok: false, reason: "unreadable", message: `技能包不可读：${id}` };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return { ok: false, reason: "invalid", message: `技能包 JSON 损坏：${id}` };
    }
    const parsed = parseKnowHowDocument(raw, { id, defaultStatus });
    if (!parsed.ok) {
      return { ok: false, reason: "invalid", message: `${id}: ${parsed.message}` };
    }
    return { ok: true, skill: { document: parsed.document, source, path, warnings: parsed.warnings } };
  }
  return { ok: false, reason: "not_found", message: `技能不存在：${id}` };
}

export interface ListOptions {
  /** `official` = 只读目录；`store` = 覆盖层；`all` = 合并（覆盖层覆盖同名官方）。 */
  source?: "all" | "official" | "store";
  status?: string;
  owner?: string;
  q?: string;
}

export interface ListResult {
  skills: KnowHowSummary[];
  counts: { official: number; store: number; total: number; published: number; pending: number; private: number };
  invalid: { id: string; message: string }[];
}

/**
 * 列表。坏包不参与计数但会出现在 `invalid` 里 —— 101 校验需要看见坏包，
 * 而不是让它在 `filter` 里消失。
 */
export function listSkills(options: ListOptions = {}): ListResult {
  const source = options.source ?? "all";
  const wanted = new Set<string>();
  if (source === "all" || source === "official") for (const id of officialSkillIds()) wanted.add(id);
  if (source === "all" || source === "store") for (const id of overlaySkillIds()) wanted.add(id);

  const skills: KnowHowSummary[] = [];
  const invalid: { id: string; message: string }[] = [];
  const counts = { official: 0, store: 0, total: 0, published: 0, pending: 0, private: 0 };
  const q = options.q?.trim().toLowerCase();

  for (const id of [...wanted].sort()) {
    const loaded = loadSkill(id);
    if (!loaded.ok) {
      invalid.push({ id, message: loaded.message });
      continue;
    }
    const summary = summarize(loaded.skill.document);
    if (!options.status || options.status === "all" || summary.status === options.status) {
      if (!options.owner || summary.owner === options.owner) {
        skills.push(summary);
      }
    }
    counts.total += 1;
    if (loaded.skill.source === "official") counts.official += 1;
    else counts.store += 1;
    if (summary.status === "published") counts.published += 1;
    else if (summary.status === "pending_publication") counts.pending += 1;
    else counts.private += 1;
  }

  const filtered = q
    ? skills.filter((s) => `${s.id}\n${s.entrypoint}\n${s.owner}`.toLowerCase().includes(q))
    : skills;
  return { skills: filtered, counts, invalid };
}

/** 覆盖层写入：临时文件 + rename，避免并发读到半个 JSON。 */
export function saveSkill(document: KnowHowDocument): { ok: true; path: string } {
  const dir = storeDir();
  mkdirSync(dir, { recursive: true });
  const path = overlayPackagePath(document.id);
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify(serializeKnowHowDocument(document), null, 2)}\n`, "utf-8");
  renameSync(tmp, path);
  return { ok: true, path };
}

export function deleteSkill(id: string): boolean {
  const path = overlayPackagePath(id);
  if (!existsSync(path)) return false;
  rmSync(path, { force: true });
  return true;
}
