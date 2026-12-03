/**
 * A08 — 体验改进数据采集的同意与脱敏（improveExperience 真实接线）
 *
 * 之前 `UserPreference.improveExperience` 只是一个开关字段，没有任何读取方：
 * 用户关掉它，采集路径照旧。本模块把开关变成**可判定的同意对象**：
 *
 *   readConsent(userId)                  → { improveExperience, scopes, updated_at }
 *   shouldCollectTelemetry(userId, kind) → 采集前唯一的判定入口
 *   redactForTelemetry(payload)          → 落库/上报前唯一的脱敏入口
 *   appendConsentEvent(userId, event)    → 同意变更留痕（合规审计用）
 *
 * 原则：
 *  - 默认**关闭**细粒度 scope 之外的采集；`improveExperience=false` 时一律不采；
 *  - 脱敏是**白名单化**：只保留调用方显式声明的字段，其余丢弃；
 *  - 同意变更不可静默：每次翻转都追加一条带时间戳的本地留痕（50 条环形上限）。
 */
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hashedKey, readStateJson, writeStateJson } from "./server-store";

/**
 * 只读/只写 `UserPreference.improveExperience` 的最小 DB 面。
 * 默认 `prisma`；单测传入假实现即可，无需拉起数据库。
 */
export type ConsentDb = Pick<PrismaClient, "userPreference">;

export type TelemetryKind = "conversation" | "feedback";

export type ConsentRecord = {
  improveExperience: boolean;
  scopes: Record<TelemetryKind, boolean>;
  updated_at: string;
};

export type ConsentEvent = {
  at: string;
  actor: "user";
  userIdHash: string;
  improveExperience: boolean;
  scopes: Record<TelemetryKind, boolean>;
  source: string;
};

const SCOPE_FILE = (userId: string) => ["telemetry-scope", `${hashedKey(userId)}.json`];
const BATCH_FILE = (userId: string) => ["telemetry-buffer", `${hashedKey(userId)}.json`];
/** 同意变更留痕的环形上限。 */
const CONSENT_LOG_LIMIT = 50;
const LOG_FILE = (userId: string) => ["consent-log", `${hashedKey(userId)}.json`];

type StoredScope = { improveExperience?: boolean; scopes?: Partial<Record<TelemetryKind, boolean>>; updated_at?: string };

export async function readConsent(userId: string, db: ConsentDb = prisma): Promise<ConsentRecord> {
  const preference = await db.userPreference.findUnique({
    where: { userId },
    select: { improveExperience: true },
  });
  const stored = await readStateJson<StoredScope>(SCOPE_FILE(userId));
  const improveExperience = preference?.improveExperience ?? stored?.improveExperience ?? false;
  const scopes: Record<TelemetryKind, boolean> = {
    // 未单独授权时跟随总开关：总开关关 = 全关；总开关开 = 默认只采反馈（更保守）。
    conversation: stored?.scopes?.conversation ?? false,
    feedback: stored?.scopes?.feedback ?? improveExperience,
  };
  if (!improveExperience) {
    scopes.conversation = false;
    scopes.feedback = false;
  }
  return {
    improveExperience,
    scopes,
    updated_at: stored?.updated_at ?? new Date(0).toISOString(),
  };
}

export async function writeConsent(
  userId: string,
  next: { improveExperience: boolean; scopes?: Partial<Record<TelemetryKind, boolean>> },
  source: string,
  db: ConsentDb = prisma,
): Promise<ConsentRecord> {
  const scopes: Record<TelemetryKind, boolean> = {
    conversation: next.scopes?.conversation ?? false,
    feedback: next.scopes?.feedback ?? next.improveExperience,
  };
  const record: ConsentRecord = {
    improveExperience: next.improveExperience,
    scopes: next.improveExperience ? scopes : { conversation: false, feedback: false },
    updated_at: new Date().toISOString(),
  };
  await writeStateJson(SCOPE_FILE(userId), record);
  await db.userPreference.upsert({
    where: { userId },
    create: { userId, improveExperience: record.improveExperience },
    update: { improveExperience: record.improveExperience },
  });
  await appendConsentEvent(userId, { ...record }, source);
  return record;
}

/** 采集前的唯一闸门：任何上报路径都必须先过这里。 */
export async function shouldCollectTelemetry(
  userId: string,
  kind: TelemetryKind,
  db: ConsentDb = prisma,
): Promise<boolean> {
  const consent = await readConsent(userId, db);
  return consent.improveExperience && consent.scopes[kind] === true;
}

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const PHONE = /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g;
const SENSITIVE_KEY = /(token|secret|password|passwd|credential|authorization|cookie|api[-_]?key|signature)/i;

/**
 * 白名单式脱敏：只保留 `allowed` 里声明的键，字符串值再抹掉邮箱/手机号，
 * 命中敏感键名的**整键丢弃**（不是打码——打码仍可能泄露长度/前缀）。
 */
export function redactForTelemetry(
  payload: Record<string, unknown>,
  allowed: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of allowed) {
    if (!(key in payload)) continue;
    if (SENSITIVE_KEY.test(key)) continue;
    const value = payload[key];
    if (typeof value === "string") out[key] = value.replace(EMAIL, "[email]").replace(PHONE, "[phone]");
    else if (typeof value === "number" || typeof value === "boolean" || value === null) out[key] = value;
    else if (Array.isArray(value)) {
      out[key] = value
        .filter((entry) => typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean")
        .map((entry) => (typeof entry === "string" ? entry.replace(EMAIL, "[email]").replace(PHONE, "[phone]") : entry));
    }
    // 嵌套对象一律不采：避免把整段对话/工具参数带进遥测。
  }
  return out;
}

export async function appendConsentEvent(
  userId: string,
  record: { improveExperience: boolean; scopes: Record<TelemetryKind, boolean> },
  source: string,
): Promise<void> {
  const existing = (await readStateJson<ConsentEvent[]>(LOG_FILE(userId))) ?? [];
  const event: ConsentEvent = {
    at: new Date().toISOString(),
    actor: "user",
    userIdHash: hashedKey(userId),
    improveExperience: record.improveExperience,
    scopes: record.scopes,
    source,
  };
  const next = [...existing, event].slice(-CONSENT_LOG_LIMIT);
  await writeStateJson(LOG_FILE(userId), next);
}

export async function readConsentLog(userId: string): Promise<ConsentEvent[]> {
  return (await readStateJson<ConsentEvent[]>(LOG_FILE(userId))) ?? [];
}

/** 关闭采集时清空尚未上报的缓冲（当前只有本地暂存，未来接队列时在这里补一刀）。 */
export async function purgeTelemetryBuffers(userId: string): Promise<number> {
  const buffer = await readStateJson<unknown[]>(BATCH_FILE(userId));
  const purged = Array.isArray(buffer) ? buffer.length : 0;
  if (purged > 0) await writeStateJson(BATCH_FILE(userId), []);
  return purged;
}

/** 供采集方暂存（不在本卡范围内上报）；关闭同意时由 purgeTelemetryBuffers 清空。 */
export async function bufferTelemetry(
  userId: string,
  kind: TelemetryKind,
  payload: Record<string, unknown>,
  db: ConsentDb = prisma,
): Promise<boolean> {
  if (!(await shouldCollectTelemetry(userId, kind, db))) return false;
  const existing = (await readStateJson<unknown[]>(BATCH_FILE(userId))) ?? [];
  await writeStateJson(BATCH_FILE(userId), [...existing, { kind, at: new Date().toISOString(), payload }].slice(-200));
  return true;
}
