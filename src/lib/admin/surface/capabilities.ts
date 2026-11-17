/**
 * 能力目录（`/api/admin/capabilities`）。
 *
 * 我们手上只有两样真东西：
 *   1. 上游 84 条能力 id 的**契约快照**（`CAPABILITY_IDS`，逐字抄自抓包，
 *      本身不是实现，也不代表我们做完了 84 项能力）；
 *   2. 本地技能索引 `BIOAGENT_SKILLS`（91 条，来自本地目录）。
 *
 * 所以这个端点做的是**对账**而不是宣称：把每条上游能力 id 与本地技能索引做
 * 精确/规范化匹配，给出 `matchedSkillId` 与 `matchKind`，再叠加运营在
 * PlatformConfig(`capabilities`) 里显式设置的开关。没有匹配的能力一律
 * `matchedSkillId: null`，不编造名字。
 */

import { CAPABILITY_DISCIPLINES, CAPABILITY_FIELDS, CAPABILITY_IDS } from "@/lib/agent/biomni/admin-contract";
import { BIOAGENT_SKILLS } from "@/lib/biomni/skills-index";
import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";

export const CAPABILITY_NAMESPACE = "capabilities";

export type CapabilityMatchKind = "exact" | "normalized" | "none";

export type CapabilityRow = {
  id: string;
  matchedSkillId: string | null;
  matchKind: CapabilityMatchKind;
  skillCategory: string | null;
  /** 运营显式开关；未设置时按“有本地技能即视为可用”推断。 */
  enabled: boolean;
  enabledSource: "override" | "inferred";
  enterprise: boolean;
  note: string;
};

function normalize(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function tokenKey(value: string) {
  return normalize(value).split("-").filter(Boolean).sort().join("-");
}

type Override = { enabled?: boolean; enterprise?: boolean; note?: string };

function parseOverride(json: string): Override {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Override = {};
    const raw = parsed as Record<string, unknown>;
    if (typeof raw.enabled === "boolean") out.enabled = raw.enabled;
    if (typeof raw.enterprise === "boolean") out.enterprise = raw.enterprise;
    if (typeof raw.note === "string") out.note = raw.note;
    return out;
  } catch {
    return {};
  }
}

export async function readCapabilityOverrides(): Promise<Map<string, Override>> {
  const rows = await prisma.platformConfig.findMany({
    where: { namespace: CAPABILITY_NAMESPACE },
    select: { key: true, valueJson: true },
  });
  return new Map(rows.map((row) => [row.key, parseOverride(row.valueJson)]));
}

/** 上游能力 id → 本地技能索引的匹配表（纯函数，测试可直接跑）。 */
export function matchCapabilities(
  capabilityIds: readonly string[] = CAPABILITY_IDS,
  skills: readonly { id: string; category: string }[] = BIOAGENT_SKILLS,
) {
  const byId = new Map(skills.map((skill) => [skill.id, skill]));
  const byNormalized = new Map<string, { id: string; category: string }>();
  const byTokens = new Map<string, { id: string; category: string }>();
  for (const skill of skills) {
    byNormalized.set(normalize(skill.id), skill);
    byTokens.set(tokenKey(skill.id), skill);
  }

  return capabilityIds.map((id) => {
    const exact = byId.get(id);
    if (exact) return { id, skill: exact, matchKind: "exact" as CapabilityMatchKind };
    const normalized = byNormalized.get(normalize(id));
    if (normalized) return { id, skill: normalized, matchKind: "normalized" as CapabilityMatchKind };
    const tokens = byTokens.get(tokenKey(id));
    if (tokens) return { id, skill: tokens, matchKind: "normalized" as CapabilityMatchKind };
    return { id, skill: null, matchKind: "none" as CapabilityMatchKind };
  });
}

export async function listCapabilities(): Promise<{
  items: CapabilityRow[];
  totals: { contract: number; matched: number; exact: number; normalized: number; unmatched: number; enabled: number };
  contract: { fields: readonly string[]; disciplines: readonly string[] };
  localSkillCount: number;
  notice: string;
}> {
  const overrides = await readCapabilityOverrides();
  const matched = matchCapabilities();

  const items: CapabilityRow[] = matched.map((entry) => {
    const override = overrides.get(entry.id);
    const inferredEnabled = entry.skill !== null;
    return {
      id: entry.id,
      matchedSkillId: entry.skill?.id ?? null,
      matchKind: entry.matchKind,
      skillCategory: entry.skill?.category ?? null,
      enabled: override?.enabled ?? inferredEnabled,
      enabledSource: override?.enabled === undefined ? "inferred" : "override",
      enterprise: override?.enterprise ?? false,
      note: override?.note ?? "",
    };
  });

  const exact = items.filter((item) => item.matchKind === "exact").length;
  const normalized = items.filter((item) => item.matchKind === "normalized").length;

  return {
    items,
    totals: {
      contract: CAPABILITY_IDS.length,
      matched: items.filter((item) => item.matchedSkillId).length,
      exact,
      normalized,
      unmatched: items.filter((item) => !item.matchedSkillId).length,
      enabled: items.filter((item) => item.enabled).length,
    },
    contract: { fields: CAPABILITY_FIELDS, disciplines: CAPABILITY_DISCIPLINES },
    localSkillCount: BIOAGENT_SKILLS.length,
    notice:
      "84 条是上游契约 id 集，不是我们的能力验收数；matchedSkillId 是本地技能索引的匹配结果，unmatched 能力表示本地没有对应技能。",
  };
}

/**
 * 用本地匹配结果生成默认开关文档。只写 `enabled`，不写 `enterprise`
 * （后者是商务属性，不能由匹配结果推断）。
 */
export function buildCapabilityDefaults(): { key: string; value: { enabled: boolean } }[] {
  return matchCapabilities().map((entry) => ({ key: entry.id, value: { enabled: entry.skill !== null } }));
}

/**
 * 把默认开关写进 `capabilities` 命名空间。
 *
 * 幂等：只写与当前值不同的键；没有差异时不产生任何变更行。
 * 必须由调用方在已复核的写事务里执行。
 */
export async function applyCapabilityDefaults(
  tx: Prisma.TransactionClient,
  adminUserId: string,
): Promise<{ written: number; unchanged: number; versioned: number }> {
  const defaults = buildCapabilityDefaults();
  const existing = await tx.platformConfig.findMany({
    where: { namespace: CAPABILITY_NAMESPACE },
    select: { key: true, valueJson: true, version: true },
  });
  const current = new Map(existing.map((row) => [row.key, row]));

  let written = 0;
  let unchanged = 0;
  for (const item of defaults) {
    const afterJson = JSON.stringify(item.value);
    const prior = current.get(item.key);
    if (prior && prior.valueJson === afterJson) {
      unchanged += 1;
      continue;
    }
    const version = (prior?.version ?? 0) + 1;
    if (prior) {
      await tx.platformConfig.update({
        where: { namespace_key: { namespace: CAPABILITY_NAMESPACE, key: item.key } },
        data: { valueJson: afterJson, version, updatedByAdminId: adminUserId },
      });
    } else {
      await tx.platformConfig.create({
        data: { namespace: CAPABILITY_NAMESPACE, key: item.key, valueJson: afterJson, version, updatedByAdminId: adminUserId },
      });
    }
    await tx.platformConfigChange.create({
      data: {
        namespace: CAPABILITY_NAMESPACE,
        key: item.key,
        requestId: `cap-default-${item.key}-v${version}`,
        version,
        beforeJson: prior?.valueJson ?? "null",
        afterJson,
        reason: "由本地技能索引导入默认能力开关",
        adminUserId,
      },
    });
    written += 1;
  }
  return { written, unchanged, versioned: written };
}
