import { prisma } from "@/lib/db";
import { SettingsHttpError } from "./http";

/**
 * 个性化设置（W7）。
 *
 * 之前每个控件各自写库，于是「改了代码语言再改图片格式」只有最后一项被记住
 * —— 前一次的写入被后一次的部分更新覆盖。这里把七项当作**一个对象**读写：
 * 读回完整快照，保存时一次 upsert 全量列，从根上消掉「只记住最后一项」。
 */

export const CODE_LANGS = ["python", "r", "any"] as const;
export const IMAGE_FORMATS = ["png", "svg", "any"] as const;
export const THEMES = ["classic", "modern"] as const;

export type CodeLang = (typeof CODE_LANGS)[number];
export type ImageFormat = (typeof IMAGE_FORMATS)[number];
export type ThemeName = (typeof THEMES)[number];

export type Personalization = {
  codeLang: CodeLang;
  imageFormat: ImageFormat;
  theme: ThemeName;
  /** 附加要求：自由文本条目，按数组存，渲染时逐条注入提示词。 */
  instructions: string[];
  reuseLast: boolean;
  autoReview: boolean;
  /** 是否允许自动拆分并行子任务。 */
  subAgents: boolean;
};

export const DEFAULT_PERSONALIZATION: Personalization = {
  codeLang: "any",
  imageFormat: "any",
  theme: "classic",
  instructions: [],
  reuseLast: false,
  autoReview: true,
  subAgents: true,
};

const MAX_INSTRUCTIONS = 20;
const MAX_INSTRUCTION_LENGTH = 500;

function parseInstructions(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string").slice(0, MAX_INSTRUCTIONS);
  } catch {
    // 历史行可能存的是纯文本；不要让一条坏数据把整个设置页打空。
    return [];
  }
}

export async function readPersonalization(userId: string): Promise<Personalization> {
  const row = await prisma.userPreference.findUnique({ where: { userId } });
  if (!row) return { ...DEFAULT_PERSONALIZATION };
  return {
    codeLang: (CODE_LANGS as readonly string[]).includes(row.codeLang) ? (row.codeLang as CodeLang) : "any",
    imageFormat: (IMAGE_FORMATS as readonly string[]).includes(row.imageFormat)
      ? (row.imageFormat as ImageFormat)
      : "any",
    theme: (THEMES as readonly string[]).includes(row.theme) ? (row.theme as ThemeName) : "classic",
    instructions: parseInstructions(row.instructionsJson),
    reuseLast: row.reuseLast,
    autoReview: row.autoReview,
    subAgents: row.subAgents,
  };
}

const ALLOWED_KEYS = new Set([
  "codeLang",
  "imageFormat",
  "theme",
  "instructions",
  "reuseLast",
  "autoReview",
  "subAgents",
]);

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new SettingsHttpError(400, `invalid_${field}`);
  }
  return value as T;
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new SettingsHttpError(400, `invalid_${field}`);
  return value;
}

function instructionList(value: unknown): string[] {
  if (!Array.isArray(value)) throw new SettingsHttpError(400, "invalid_instructions");
  const cleaned = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
  if (cleaned.some((item) => item.length > MAX_INSTRUCTION_LENGTH)) {
    throw new SettingsHttpError(400, "instruction_too_long");
  }
  return cleaned.slice(0, MAX_INSTRUCTIONS);
}

/**
 * 接受任意子集（前端可以只发改动的那一项），但**一次写全量列**：未提交的键
 * 用当前值补齐，所以不存在"把别的项写成默认值"的副作用。
 */
export async function savePersonalization(
  userId: string,
  input: Record<string, unknown>,
): Promise<Personalization> {
  const unknown = Object.keys(input).filter((key) => !ALLOWED_KEYS.has(key));
  if (unknown.length) throw new SettingsHttpError(400, `unknown_keys:${unknown.join(",")}`);

  const current = await readPersonalization(userId);
  const next: Personalization = { ...current };

  if ("codeLang" in input) next.codeLang = oneOf(input.codeLang, CODE_LANGS, "codeLang");
  if ("imageFormat" in input) next.imageFormat = oneOf(input.imageFormat, IMAGE_FORMATS, "imageFormat");
  if ("theme" in input) next.theme = oneOf(input.theme, THEMES, "theme");
  if ("instructions" in input) next.instructions = instructionList(input.instructions);
  if ("reuseLast" in input) next.reuseLast = bool(input.reuseLast, "reuseLast");
  if ("autoReview" in input) next.autoReview = bool(input.autoReview, "autoReview");
  if ("subAgents" in input) next.subAgents = bool(input.subAgents, "subAgents");

  const data = {
    codeLang: next.codeLang,
    imageFormat: next.imageFormat,
    theme: next.theme,
    instructionsJson: JSON.stringify(next.instructions),
    reuseLast: next.reuseLast,
    autoReview: next.autoReview,
    subAgents: next.subAgents,
  };
  await prisma.userPreference.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  });
  return next;
}
