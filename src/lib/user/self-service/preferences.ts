/**
 * 用户级偏好与个性化（`/api/users/me/preferences`、`/personalization`、`/default-org`）。
 *
 * 两个概念刻意分开，对应上游两个资源：
 *   - **preferences**：行为开关（语言、时区、主题、Auto 模式、通知渠道、默认组织）
 *   - **personalization**：会进入对话上下文的资料文本（显示名、职位、研究方向、自定义指令）
 *
 * 合并成一个文档会带来一个具体问题：改一句自定义指令也会 bump 偏好版本，
 * 让"偏好变更"的审计噪声盖住真正的开关变化。
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

export type PreferencesDoc = {
  locale: string;
  timezone: string;
  theme: Theme;
  autoMode: boolean;
  defaultOrgId: string;
  notifications: { inApp: boolean; email: boolean; product: boolean };
  version: number;
  updatedAt: string | null;
  isDefault: boolean;
};

export const DEFAULT_PREFERENCES: Omit<PreferencesDoc, "version" | "updatedAt" | "isDefault"> = {
  locale: "zh-CN",
  timezone: "Asia/Shanghai",
  theme: "system",
  autoMode: false,
  defaultOrgId: "",
  notifications: { inApp: true, email: false, product: true },
};

const LOCALE_RE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/;

export function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function parseNotifications(json: string) {
  const base = { ...DEFAULT_PREFERENCES.notifications };
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return base;
    const raw = parsed as Record<string, unknown>;
    for (const key of ["inApp", "email", "product"] as const) {
      if (typeof raw[key] === "boolean") base[key] = raw[key] as boolean;
    }
  } catch {
    /* 脏 JSON 退化为默认值，不静默改写库 */
  }
  return base;
}

export async function readPreferences(userId: string): Promise<PreferencesDoc> {
  const row = await prisma.userPreference.findUnique({ where: { userId } });
  if (!row) {
    return { ...DEFAULT_PREFERENCES, notifications: { ...DEFAULT_PREFERENCES.notifications }, version: 0, updatedAt: null, isDefault: true };
  }
  return {
    locale: row.locale,
    timezone: row.timezone,
    theme: (THEMES as readonly string[]).includes(row.theme) ? (row.theme as Theme) : "system",
    autoMode: row.autoMode,
    defaultOrgId: row.defaultOrgId,
    notifications: parseNotifications(row.notificationsJson),
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    isDefault: false,
  };
}

export type PreferencePatch = Partial<{
  locale: string;
  timezone: string;
  theme: Theme;
  autoMode: boolean;
  defaultOrgId: string;
  notifications: Partial<{ inApp: boolean; email: boolean; product: boolean }>;
}>;

export class PreferenceInvalid extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "PreferenceInvalid";
  }
}

/** 校验 patch 并合并成新文档（不改库）。 */
export async function mergePreferences(userId: string, patch: PreferencePatch): Promise<PreferencesDoc> {
  const current = await readPreferences(userId);
  const next: PreferencesDoc = { ...current, notifications: { ...current.notifications } };

  if (patch.locale !== undefined) {
    if (typeof patch.locale !== "string" || !LOCALE_RE.test(patch.locale)) throw new PreferenceInvalid("invalid_locale");
    next.locale = patch.locale;
  }
  if (patch.timezone !== undefined) {
    if (typeof patch.timezone !== "string" || !isValidTimezone(patch.timezone)) throw new PreferenceInvalid("invalid_timezone");
    next.timezone = patch.timezone;
  }
  if (patch.theme !== undefined) {
    if (!(THEMES as readonly string[]).includes(patch.theme)) throw new PreferenceInvalid("invalid_theme");
    next.theme = patch.theme;
  }
  if (patch.autoMode !== undefined) {
    if (typeof patch.autoMode !== "boolean") throw new PreferenceInvalid("invalid_auto_mode");
    next.autoMode = patch.autoMode;
  }
  if (patch.notifications !== undefined) {
    if (!patch.notifications || typeof patch.notifications !== "object") throw new PreferenceInvalid("invalid_notifications");
    for (const key of ["inApp", "email", "product"] as const) {
      const value = (patch.notifications as Record<string, unknown>)[key];
      if (value === undefined) continue;
      if (typeof value !== "boolean") throw new PreferenceInvalid("invalid_notifications");
      next.notifications[key] = value;
    }
  }
  if (patch.defaultOrgId !== undefined) {
    const orgId = String(patch.defaultOrgId);
    if (orgId) {
      const membership = await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: orgId, userId } },
        select: { status: true },
      });
      if (!membership || membership.status !== "active") throw new PreferenceInvalid("default_org_not_a_membership");
    }
    next.defaultOrgId = orgId;
  }
  return next;
}

export async function writePreferences(
  tx: Prisma.TransactionClient,
  userId: string,
  next: PreferencesDoc,
): Promise<PreferencesDoc> {
  const existing = await tx.userPreference.findUnique({ where: { userId } });
  const data = {
    locale: next.locale,
    timezone: next.timezone,
    theme: next.theme,
    autoMode: next.autoMode,
    defaultOrgId: next.defaultOrgId,
    notificationsJson: JSON.stringify(next.notifications),
    version: (existing?.version ?? 0) + 1,
  };
  const row = existing
    ? await tx.userPreference.update({ where: { userId }, data })
    : await tx.userPreference.create({ data: { userId, ...data } });
  return {
    locale: row.locale,
    timezone: row.timezone,
    theme: row.theme as Theme,
    autoMode: row.autoMode,
    defaultOrgId: row.defaultOrgId,
    notifications: parseNotifications(row.notificationsJson),
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    isDefault: false,
  };
}

/* ------------------------------------------------------------------ *
 * 默认组织：读偏好 + 用户真实成员关系，不一致时以成员关系为准
 * ------------------------------------------------------------------ */

export async function resolveDefaultOrg(userId: string) {
  const [prefs, memberships] = await Promise.all([
    readPreferences(userId),
    prisma.organizationMember.findMany({
      where: { userId, status: "active" },
      select: { organizationId: true, role: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const ids = memberships.map((member) => member.organizationId);
  const organizations = ids.length
    ? await prisma.organization.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, slug: true, status: true },
      })
    : [];
  const byId = new Map(organizations.map((org) => [org.id, org]));
  const configured = prefs.defaultOrgId && byId.has(prefs.defaultOrgId) ? prefs.defaultOrgId : "";
  const fallback = ids.find((id) => byId.get(id)?.status === "active") ?? "";
  const effectiveId = configured || fallback;
  const org = effectiveId ? byId.get(effectiveId) ?? null : null;

  return {
    defaultOrgId: effectiveId,
    configuredOrgId: prefs.defaultOrgId,
    source: configured ? ("preference" as const) : effectiveId ? ("first-membership" as const) : ("none" as const),
    organization: org,
    organizations: memberships.map((member) => ({
      id: member.organizationId,
      role: member.role,
      name: byId.get(member.organizationId)?.name ?? "",
      slug: byId.get(member.organizationId)?.slug ?? "",
      status: byId.get(member.organizationId)?.status ?? "unknown",
    })),
  };
}

/* ------------------------------------------------------------------ *
 * 个性化资料
 * ------------------------------------------------------------------ */

export const PERSONALIZATION_LIMITS = {
  displayName: 80,
  jobTitle: 120,
  researchArea: 200,
  customInstructions: 4000,
} as const;

export type PersonalizationDoc = {
  displayName: string;
  jobTitle: string;
  researchArea: string;
  customInstructions: string;
  updatedAt: string | null;
  isDefault: boolean;
};

const EMPTY_PERSONALIZATION: Omit<PersonalizationDoc, "updatedAt" | "isDefault"> = {
  displayName: "",
  jobTitle: "",
  researchArea: "",
  customInstructions: "",
};

export async function readPersonalization(userId: string): Promise<PersonalizationDoc> {
  const row = await prisma.userPersonalization.findUnique({ where: { userId } });
  if (!row) return { ...EMPTY_PERSONALIZATION, updatedAt: null, isDefault: true };
  return {
    displayName: row.displayName,
    jobTitle: row.jobTitle,
    researchArea: row.researchArea,
    customInstructions: row.customInstructions,
    updatedAt: row.updatedAt.toISOString(),
    isDefault: false,
  };
}

export async function writePersonalization(
  tx: Prisma.TransactionClient,
  userId: string,
  patch: Partial<Omit<PersonalizationDoc, "updatedAt" | "isDefault">>,
): Promise<PersonalizationDoc> {
  const current = await tx.userPersonalization.findUnique({ where: { userId } });
  const merged: Record<string, string> = {
    displayName: current?.displayName ?? EMPTY_PERSONALIZATION.displayName,
    jobTitle: current?.jobTitle ?? EMPTY_PERSONALIZATION.jobTitle,
    researchArea: current?.researchArea ?? EMPTY_PERSONALIZATION.researchArea,
    customInstructions: current?.customInstructions ?? EMPTY_PERSONALIZATION.customInstructions,
  };
  for (const key of Object.keys(PERSONALIZATION_LIMITS) as (keyof typeof PERSONALIZATION_LIMITS)[]) {
    const value = patch[key];
    if (value === undefined) continue;
    if (typeof value !== "string") throw new PreferenceInvalid(`invalid_${key}`);
    if (value.length > PERSONALIZATION_LIMITS[key]) throw new PreferenceInvalid(`${key}_too_long`);
    merged[key] = value;
  }
  const data = {
    displayName: merged.displayName,
    jobTitle: merged.jobTitle,
    researchArea: merged.researchArea,
    customInstructions: merged.customInstructions,
  };
  const row = current
    ? await tx.userPersonalization.update({ where: { userId }, data })
    : await tx.userPersonalization.create({ data: { userId, ...data } });
  return {
    displayName: row.displayName,
    jobTitle: row.jobTitle,
    researchArea: row.researchArea,
    customInstructions: row.customInstructions,
    updatedAt: row.updatedAt.toISOString(),
    isDefault: false,
  };
}
