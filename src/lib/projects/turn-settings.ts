/**
 * 一轮任务开始时，项目设置（Settings → Projects 三块）从哪儿读。
 *
 * 上游语义：**Project settings are captured when a task is created** —— 改设置
 * 只影响之后新建的任务。所以正常路径读会话创建时写下的快照
 * （`AgentSessionState.optionsJson.project_settings`），不是读项目当前值。
 *
 * 两条兜底：
 *  - 这一波之前建的会话没有快照（当时只写 options 没读），读项目当前值并标注
 *    `source: "project"`，让调用方（和测试）能区分「快照」与「兜底」；
 *  - 会话没有项目、或项目三块都空 → `source: "none"`，不产生空围栏。
 *
 * 本模块只在服务端使用（读 prisma）。
 */

import { prisma } from "@/lib/db";
import {
  decodeProjectSettings,
  decodeStringArray,
  projectSettingsPromptBlock,
  type ProjectSettings,
} from "./settings";

export type ProjectSettingsSource = "snapshot" | "project" | "none";

export type TurnProjectSettings = {
  settings: ProjectSettings;
  source: ProjectSettingsSource;
  /** 快照写入时间（ISO）；兜底或空时为 null。 */
  capturedAt: string | null;
};

const EMPTY: ProjectSettings = { context: "", customInstructions: [], autoSkillSlugs: [] };

function isNonEmpty(settings: ProjectSettings): boolean {
  return settings.context.trim().length > 0 || settings.customInstructions.length > 0 || settings.autoSkillSlugs.length > 0;
}

/** 快照是 `{...三块, capturedAt}`；三块以**数组**形态存进 options（不是库里的 JSON 字符串），但两种都要能读。 */
function decodeSnapshot(raw: string | null | undefined): (ProjectSettings & { capturedAt?: string }) | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const candidate = (parsed as Record<string, unknown>).project_settings;
    if (!candidate || typeof candidate !== "object") return null;
    const snapshot = candidate as Record<string, unknown>;
    const asArray = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.filter((item): item is string => typeof item === "string")
        : typeof value === "string"
          ? decodeStringArray(value)
          : [];
    return {
      context: typeof snapshot.context === "string" ? snapshot.context : "",
      customInstructions: asArray(snapshot.customInstructions),
      autoSkillSlugs: asArray(snapshot.autoSkillSlugs),
      capturedAt: typeof snapshot.capturedAt === "string" ? snapshot.capturedAt : undefined,
    };
  } catch {
    return null;
  }
}

export async function readProjectSettingsForTurn(
  conversationId: string,
  projectId: string | null | undefined,
): Promise<TurnProjectSettings> {
  if (!conversationId) return { settings: EMPTY, source: "none", capturedAt: null };
  try {
    const state = await prisma.agentSessionState.findUnique({
      where: { conversationId },
      select: { optionsJson: true },
    });
    const snapshot = decodeSnapshot(state?.optionsJson);
    if (snapshot && isNonEmpty(snapshot)) {
      return { settings: snapshot, source: "snapshot", capturedAt: snapshot.capturedAt ?? null };
    }
  } catch {
    /* 快照读失败不该拦掉这一轮：落到项目当前值。 */
  }

  if (!projectId) return { settings: EMPTY, source: "none", capturedAt: null };
  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { context: true, customInstructions: true, autoSkillSlugs: true },
    });
    const settings = decodeProjectSettings(project ?? {});
    if (!isNonEmpty(settings)) return { settings: EMPTY, source: "none", capturedAt: null };
    return { settings, source: "project", capturedAt: null };
  } catch {
    return { settings: EMPTY, source: "none", capturedAt: null };
  }
}

/** 便捷封装：一次拿到「提示词块 + 要交给内核暂存的技能 slug」。 */
export async function projectTurnContext(
  conversationId: string,
  projectId: string | null | undefined,
): Promise<{ promptBlock: string; skillSlugs: string[]; source: ProjectSettingsSource; capturedAt: string | null }> {
  const turn = await readProjectSettingsForTurn(conversationId, projectId);
  return {
    promptBlock: projectSettingsPromptBlock(turn.settings),
    skillSlugs: turn.settings.autoSkillSlugs,
    source: turn.source,
    capturedAt: turn.capturedAt,
  };
}
