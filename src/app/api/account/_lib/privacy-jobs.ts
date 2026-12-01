/**
 * A08 — 自助注销（异步软删 + 匿名化队列）与 PIPL 个人数据导出
 *
 * 为什么改：原实现只往 `Feedback` 写一张"注销申请"工单，账号本身不动、数据不动、
 * 没有状态机也没有执行证据——既不是"注销"，也无法向监管说明"删了什么、何时删的"。
 *
 * 现在的形态（对端空白区，INV-07 §4-7）：
 *
 *   申请 ──▶ queued（冷静期 7 天，可取消）
 *            └─ 到期 ──▶ anonymizing ──▶ completed（软删 + 匿名化 + 会话吊销）
 *                        └─ 失败 ──▶ failed（保留证据，可人工重跑）
 *
 *   导出 ──▶ queued ──▶ packaging ──▶ completed（一次性 token，24h 过期即失效）
 *
 * 硬约束：
 *  - **软删**：不物理删行。`User` 里的 PII 就地匿名化，会话全部吊销，组织成员关系置 revoked；
 *    账单/发票等法定留存数据保留（不匿名化会影响对账，属法定豁免）。
 *  - 仍是组织 owner 时**拒绝**注销（409 `org_ownership_transfer_required`）：
 *    否则会把整个团队写死，这比"删不干净"更糟。
 *  - 导出下载必须同时满足：本人会话 + 一次性 token + 未过期；三者缺一即 404/410。
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  deleteStateFile,
  hashedKey,
  listStateDir,
  readStateBytes,
  readStateJson,
  writeStateBytes,
  writeStateJson,
} from "./server-store";
import { appendConsentEvent, purgeTelemetryBuffers, readConsentLog } from "./consent";

export const DELETION_COOLING_OFF_DAYS = 7;
export const EXPORT_TTL_HOURS = 24;
export const EXPORT_MAX_BYTES = 32 * 1024 * 1024;

/**
 * 可替换的 DB 面：默认 `prisma`，单测注入假实现（本模块的**状态机**与数据库无关，
 * 只有"是否还是 owner""匿名化写了几行"需要 DB）。
 */
export type PrivacyDb = Pick<PrismaClient, "organization">;

export type AnonymizedCounts = { sessions: number; memberships: number; preferences: number };

export class PrivacyError extends Error {
  constructor(public code: string, public status: number) {
    super(code);
    this.name = "PrivacyError";
  }
}

export type JobStatus = "queued" | "processing" | "completed" | "failed" | "canceled";

export type ExportArtifact = {
  file_id: string;
  token_hash: string;
  byte_size: number;
  sha256: string;
  created_at: string;
  expires_at: string;
};

export type DeletionJob = {
  id: string;
  status: JobStatus;
  requested_at: string;
  scheduled_for: string;
  reason: string;
  attempts: number;
  updated_at: string;
  completed_at?: string;
  canceled_at?: string;
  error?: string;
  anonymized?: { sessions: number; memberships: number; preferences: number };
};

export type ExportJob = {
  id: string;
  status: JobStatus;
  requested_at: string;
  updated_at: string;
  attempts: number;
  artifact?: ExportArtifact;
  error?: string;
};

export type PrivacyJobs = {
  user_id: string;
  deletion?: DeletionJob;
  export?: ExportJob;
};

const JOBS_FILE = (userId: string) => ["privacy-jobs", `${hashedKey(userId)}.json`];
const EXPORT_BLOB = (userId: string, fileId: string) => ["privacy-exports", hashedKey(userId), `${fileId}.json`];

function nowIso(now: Date): string {
  return now.toISOString();
}

export async function readJobs(userId: string): Promise<PrivacyJobs> {
  return (await readStateJson<PrivacyJobs>(JOBS_FILE(userId))) ?? { user_id: userId };
}

async function writeJobs(userId: string, jobs: PrivacyJobs): Promise<void> {
  await writeStateJson(JOBS_FILE(userId), { ...jobs, user_id: userId });
}

/** 组织 owner 不允许自助注销；团队不能因为一个人走而变成孤儿。 */
async function assertDeletable(db: PrivacyDb, userId: string): Promise<void> {
  const owned = await db.organization.count({ where: { ownerUserId: userId, status: "active" } });
  if (owned > 0) throw new PrivacyError("org_ownership_transfer_required", 409);
}

export async function requestDeletion(
  userId: string,
  input: { confirmation: unknown; reason: unknown },
  now = new Date(),
  db: PrivacyDb = prisma,
): Promise<{ job: DeletionJob; duplicate: boolean }> {
  if (input.confirmation !== "注销") throw new PrivacyError("confirmation_required", 400);
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length > 1000) throw new PrivacyError("reason_too_long", 400);
  await assertDeletable(db, userId);

  const jobs = await readJobs(userId);
  if (jobs.deletion && ["queued", "processing"].includes(jobs.deletion.status)) {
    return { job: jobs.deletion, duplicate: true };
  }

  const job: DeletionJob = {
    id: `del_${randomBytes(12).toString("hex")}`,
    status: "queued",
    requested_at: nowIso(now),
    scheduled_for: new Date(now.getTime() + DELETION_COOLING_OFF_DAYS * 86_400_000).toISOString(),
    reason,
    attempts: 0,
    updated_at: nowIso(now),
  };
  await writeJobs(userId, { ...jobs, deletion: job });
  return { job, duplicate: false };
}

export async function cancelDeletion(userId: string, now = new Date()): Promise<DeletionJob | null> {
  const jobs = await readJobs(userId);
  if (!jobs.deletion || jobs.deletion.status !== "queued") return null;
  const job: DeletionJob = { ...jobs.deletion, status: "canceled", canceled_at: nowIso(now), updated_at: nowIso(now) };
  await writeJobs(userId, { ...jobs, deletion: job });
  return job;
}

/**
 * 匿名化（软删）。在**一个事务**里完成会话吊销、成员关系撤销、PII 覆写，
 * 任何一步失败整体回滚——不允许出现"会话还在、昵称已清"的半截状态。
 */
export async function anonymizeUser(
  db: PrismaClient,
  userId: string,
): Promise<AnonymizedCounts> {
  return db.$transaction(async (tx) => {
    const sessions = await tx.session.deleteMany({ where: { userId } });
    const memberships = await tx.organizationMember.updateMany({
      where: { userId, status: "active" },
      data: { status: "revoked" },
    });
    const preferences = await tx.userPreference.deleteMany({ where: { userId } }).then((result) => result.count);
    await tx.userProfile.deleteMany({ where: { userId } });
    // 保留 id 与钱包/账单（法定留存），其余 PII 就地覆写；phone 改成不可登录的占位。
    await tx.user.update({
      where: { id: userId },
      data: {
        nickname: "已注销用户",
        avatar: "",
        orgName: "个人空间",
        department: "",
        contactName: "",
        email: "",
        passwordHash: "",
        phone: `deleted-${createHash("sha256").update(userId).digest("hex").slice(0, 20)}`,
      },
    });
    return { sessions: sessions.count, memberships: memberships.count, preferences };
  }, { isolationLevel: "Serializable", maxWait: 5_000, timeout: 20_000 });
}

/** 执行一条到期的注销作业；未到期或被取消则原样返回。 */
export type DeletionDeps = {
  db?: PrivacyDb;
  anonymize?: (userId: string) => Promise<AnonymizedCounts>;
};

export async function runDeletionJob(
  userId: string,
  now = new Date(),
  deps: DeletionDeps = {},
): Promise<DeletionJob | null> {
  const db = deps.db ?? prisma;
  const anonymize = deps.anonymize ?? ((id: string) => anonymizeUser(prisma, id));
  const jobs = await readJobs(userId);
  const job = jobs.deletion;
  if (!job || job.status !== "queued") return null;
  if (Date.parse(job.scheduled_for) > now.getTime()) return job;

  const processing: DeletionJob = { ...job, status: "processing", attempts: job.attempts + 1, updated_at: nowIso(now) };
  await writeJobs(userId, { ...jobs, deletion: processing });
  try {
    // 到期前一刻仍可能被提为 owner：执行时再查一次，避免"冷静期内升权 → 团队孤儿"。
    await assertDeletable(db, userId);
    const anonymized = await anonymize(userId);
    await purgeTelemetryBuffers(userId);
    await appendConsentEvent(userId, { improveExperience: false, scopes: { conversation: false, feedback: false } }, "account:deletion");
    const completed: DeletionJob = {
      ...processing,
      status: "completed",
      completed_at: nowIso(now),
      updated_at: nowIso(now),
      anonymized,
    };
    // 注销后导出包必须一并作废（导出包本身就是 PII）：删字节**并且**清掉作业里的
    // artifact 记录。只删字节的话 `readExportBundle` 会先撞上 expires_at 返回 410，
    // 语义上等于"这链接还存在、只是过期了"——而正确语义是"从未有过这个链接"。
    const survivor: PrivacyJobs = { ...jobs, deletion: completed };
    if (jobs.export?.artifact) {
      await deleteStateFile(EXPORT_BLOB(userId, jobs.export.artifact.file_id));
      survivor.export = {
        ...jobs.export,
        status: "canceled",
        updated_at: nowIso(now),
        error: "account_deleted",
        artifact: undefined,
      };
    }
    await writeJobs(userId, survivor);
    return completed;
  } catch (error) {
    const failed: DeletionJob = {
      ...processing,
      status: "failed",
      updated_at: nowIso(now),
      error: error instanceof PrivacyError ? error.code : "anonymize_failed",
    };
    await writeJobs(userId, { ...jobs, deletion: failed });
    throw error;
  }
}

/** 扫描全部作业文件，执行所有到期注销（供 cron/运维端点调用）。 */
export async function runDueDeletions(
  now = new Date(),
  deps: DeletionDeps = {},
): Promise<{ scanned: number; executed: string[]; failed: string[] }> {
  const files = await listStateDir(["privacy-jobs"]);
  const executed: string[] = [];
  const failed: string[] = [];
  for (const file of files) {
    const jobs = await readStateJson<PrivacyJobs>(["privacy-jobs", file]);
    if (!jobs?.deletion || jobs.deletion.status !== "queued") continue;
    if (Date.parse(jobs.deletion.scheduled_for) > now.getTime()) continue;
    try {
      await runDeletionJob(jobs.user_id, now, deps);
      executed.push(jobs.deletion.id);
    } catch {
      failed.push(jobs.deletion.id);
    }
  }
  return { scanned: files.length, executed, failed };
}

/** 只读预演：列出到期/未到期的注销作业，不触碰任何用户数据（运维 dry-run 用）。 */
export async function previewDeletions(now = new Date()): Promise<{
  due: Array<{ job_id: string; scheduled_for: string }>;
  scheduled: Array<{ job_id: string; scheduled_for: string }>;
}> {
  const files = await listStateDir(["privacy-jobs"]);
  const due: Array<{ job_id: string; scheduled_for: string }> = [];
  const scheduled: Array<{ job_id: string; scheduled_for: string }> = [];
  for (const file of files) {
    const jobs = await readStateJson<PrivacyJobs>(["privacy-jobs", file]);
    if (!jobs?.deletion || jobs.deletion.status !== "queued") continue;
    const entry = { job_id: jobs.deletion.id, scheduled_for: jobs.deletion.scheduled_for };
    if (Date.parse(jobs.deletion.scheduled_for) <= now.getTime()) due.push(entry);
    else scheduled.push(entry);
  }
  return { due, scheduled };
}

/** 收集个人数据（白名单字段；绝不打包他人数据或组织审计原文）。 */
export async function collectPersonalData(userId: string): Promise<Record<string, unknown>> {
  const [user, profile, preference, projects, conversations, jobs, feedback, memberships, sessions, consents] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, nickname: true, email: true, phone: true, orgName: true, department: true, contactName: true, createdAt: true },
    }),
    prisma.userProfile.findUnique({ where: { userId } }),
    prisma.userPreference.findUnique({ where: { userId } }),
    prisma.project.findMany({ where: { userId }, select: { id: true, name: true, createdAt: true }, take: 500 }),
    prisma.conversation.findMany({ where: { userId }, select: { id: true, title: true, createdAt: true }, take: 500 }),
    prisma.job.findMany({ where: { userId }, select: { id: true, status: true, createdAt: true }, take: 500 }),
    prisma.feedback.findMany({ where: { userId }, select: { id: true, category: true, title: true, status: true, createdAt: true }, take: 500 }),
    prisma.organizationMember.findMany({ where: { userId }, select: { organizationId: true, role: true, status: true, createdAt: true } }),
    prisma.session.count({ where: { userId } }),
    readConsentLog(userId),
  ]);
  if (!user) throw new PrivacyError("not_found", 404);
  return {
    schema: "biomni.personal-data-export/v1",
    generated_at: new Date().toISOString(),
    subject: { user_id: user.id },
    account: user,
    profile: profile ?? null,
    preferences: preference ?? null,
    projects,
    conversations,
    jobs,
    feedback,
    organization_memberships: memberships,
    active_sessions: sessions,
    consent_log: consents,
  };
}

export async function requestExport(userId: string, now = new Date()): Promise<ExportJob> {
  const jobs = await readJobs(userId);
  if (jobs.export && ["queued", "processing"].includes(jobs.export.status)) return jobs.export;
  const job: ExportJob = {
    id: `exp_${randomBytes(12).toString("hex")}`,
    status: "queued",
    requested_at: nowIso(now),
    updated_at: nowIso(now),
    attempts: 0,
  };
  await writeJobs(userId, { ...jobs, export: job });
  return job;
}

/** 打包导出（幂等）：写完字节后把 token 的**哈希**写进作业，token 只回给申请人一次。 */
export async function runExportJob(
  userId: string,
  now = new Date(),
  collect: (userId: string) => Promise<Record<string, unknown>> = collectPersonalData,
): Promise<{ job: ExportJob; token: string | null }> {
  const jobs = await readJobs(userId);
  const job = jobs.export;
  if (!job) throw new PrivacyError("export_not_found", 404);
  if (job.status === "completed" && job.artifact) return { job, token: null };

  const processing: ExportJob = { ...job, status: "processing", attempts: job.attempts + 1, updated_at: nowIso(now) };
  await writeJobs(userId, { ...jobs, export: processing });
  try {
    const bundle = await collect(userId);
    const bytes = Buffer.from(JSON.stringify(bundle, null, 2), "utf8");
    if (bytes.byteLength > EXPORT_MAX_BYTES) throw new PrivacyError("export_too_large", 413);
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(now.getTime() + EXPORT_TTL_HOURS * 3_600_000).toISOString();
    await writeStateBytes(EXPORT_BLOB(userId, job.id), bytes);
    const artifact: ExportArtifact = {
      file_id: job.id,
      token_hash: createHash("sha256").update(token).digest("hex"),
      byte_size: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      created_at: nowIso(now),
      expires_at: expiresAt,
    };
    const completed: ExportJob = { ...processing, status: "completed", updated_at: nowIso(now), artifact };
    await writeJobs(userId, { ...jobs, export: completed });
    return { job: completed, token };
  } catch (error) {
    const failed: ExportJob = {
      ...processing,
      status: "failed",
      updated_at: nowIso(now),
      error: error instanceof PrivacyError ? error.code : "export_failed",
    };
    await writeJobs(userId, { ...jobs, export: failed });
    throw error;
  }
}

/**
 * 下载导出包：本人会话 + 一次性 token + 未过期，三者缺一不可。
 * 返回 404/410 的具体码供前端区分（不存在 vs 过期）。
 */
export async function readExportBundle(
  userId: string,
  exportId: string,
  token: string,
  now = new Date(),
): Promise<{ bytes: Uint8Array; job: ExportJob }> {
  const jobs = await readJobs(userId);
  const job = jobs.export;
  if (!job || job.id !== exportId || !job.artifact) throw new PrivacyError("export_not_found", 404);
  const expected = Buffer.from(job.artifact.token_hash, "hex");
  const actual = Buffer.from(createHash("sha256").update(token).digest("hex"), "hex");
  if (expected.byteLength === 0 || expected.byteLength !== actual.byteLength || !timingSafeEqual(expected, actual)) {
    throw new PrivacyError("export_token_invalid", 403);
  }
  if (Date.parse(job.artifact.expires_at) <= now.getTime()) throw new PrivacyError("export_expired", 410);
  const bytes = await readStateBytes(EXPORT_BLOB(userId, exportId));
  if (!bytes) throw new PrivacyError("export_not_found", 404);
  return { bytes, job };
}
