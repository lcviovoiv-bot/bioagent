/**
 * 技能治理（`/api/admin/skills*`）。
 *
 * 数据来源只有三处，全部是真表/真目录，没有编造：
 *   1. 本地技能索引 `BIOAGENT_SKILLS`（91 条，system 来源）；
 *   2. 用户提交的发布申请 `SkillPublicationRequest`（user-created 来源）；
 *   3. `PlatformConfig(namespace = "skills")` 里的可见性、共享授权、同步元数据、
 *      导入记录（键名分别为 `visibility/<skillId>`、`shared-access`、
 *      `sync-metadata`、`imports`）。
 *
 * 因此 `/skills` 的返回会明确带 `provenance`，`/skills/system` 与
 * `/skills/user-created` 是同一个集合的两个切面，不是两套数据。
 */

import { createHash } from "crypto";
import { realpathSync, statSync, readdirSync } from "fs";
import { isAbsolute, relative, resolve } from "path";
import type { Prisma } from "@prisma/client";
import { BIOAGENT_SKILLS } from "@/lib/biomni/skills-index";
import { prisma } from "@/lib/db";

export const SKILL_NAMESPACE = "skills";
export const VISIBILITY_KEY_PREFIX = "visibility/";
export const SHARED_ACCESS_KEY = "shared-access";
export const SYNC_METADATA_KEY = "sync-metadata";
export const IMPORT_LOG_KEY = "imports";

export const SKILL_VISIBILITIES = ["private", "org", "public"] as const;
export type SkillVisibility = (typeof SKILL_VISIBILITIES)[number];

export type SkillVisibilityRule = { visibility: SkillVisibility; sharedOrgIds: string[] };

export type AdminSkillRow = {
  id: string;
  name: string;
  category: string;
  description: string;
  updated: string;
  enabled: boolean;
  provenance: "system" | "user-created";
  visibility: SkillVisibility;
  sharedOrgIds: string[];
  requestedByUserId: string | null;
  publicationStatus: "none" | "pending" | "approved" | "rejected";
};

function parseVisibility(json: string): SkillVisibilityRule | null {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const raw = parsed as Record<string, unknown>;
    const visibility = typeof raw.visibility === "string"
      && (SKILL_VISIBILITIES as readonly string[]).includes(raw.visibility)
      ? (raw.visibility as SkillVisibility)
      : null;
    if (!visibility) return null;
    const sharedOrgIds = Array.isArray(raw.sharedOrgIds)
      ? raw.sharedOrgIds.filter((item): item is string => typeof item === "string").slice(0, 200)
      : [];
    return { visibility, sharedOrgIds };
  } catch {
    return null;
  }
}

export async function readSkillVisibility(): Promise<Map<string, SkillVisibilityRule>> {
  const rows = await prisma.platformConfig.findMany({
    where: { namespace: SKILL_NAMESPACE, key: { startsWith: VISIBILITY_KEY_PREFIX } },
    select: { key: true, valueJson: true },
  });
  const out = new Map<string, SkillVisibilityRule>();
  for (const row of rows) {
    const skillId = row.key.slice(VISIBILITY_KEY_PREFIX.length);
    const rule = parseVisibility(row.valueJson);
    if (skillId && rule) out.set(skillId, rule);
  }
  return out;
}

async function readPublicationIndex() {
  const rows = await prisma.skillPublicationRequest.findMany({
    where: { status: { in: ["pending", "approved", "rejected"] } },
    orderBy: { createdAt: "desc" },
    select: { skillId: true, requestedByUserId: true, status: true },
  });
  // 每个 skill 取最近一条申请的状态
  const index = new Map<string, { requestedByUserId: string; status: AdminSkillRow["publicationStatus"] }>();
  for (const row of rows) {
    if (!index.has(row.skillId)) {
      index.set(row.skillId, { requestedByUserId: row.requestedByUserId, status: row.status as AdminSkillRow["publicationStatus"] });
    }
  }
  return index;
}

export type ListSkillOptions = {
  q?: string;
  visibility?: SkillVisibility;
  provenance?: "system" | "user-created";
  limit?: number;
  offset?: number;
};

export async function listSkills(options: ListSkillOptions = {}): Promise<{
  items: AdminSkillRow[];
  total: number;
  counts: { system: number; userCreated: number; byVisibility: Record<string, number> };
  notice: string;
}> {
  const [visibilityMap, publication] = await Promise.all([readSkillVisibility(), readPublicationIndex()]);

  const rows: AdminSkillRow[] = BIOAGENT_SKILLS.map((skill) => {
    const rule = visibilityMap.get(skill.id);
    const published = publication.get(skill.id);
    return {
      id: skill.id,
      name: skill.name,
      category: skill.category,
      description: skill.description,
      updated: skill.updated,
      enabled: skill.enabled,
      provenance: "system" as const,
      visibility: rule?.visibility ?? "public",
      sharedOrgIds: rule?.sharedOrgIds ?? [],
      requestedByUserId: published?.requestedByUserId ?? null,
      publicationStatus: published?.status ?? "none",
    };
  });

  // 申请里出现、但本地索引里没有的技能，就是用户自建技能。
  const known = new Set(rows.map((row) => row.id));
  for (const [skillId, entry] of publication) {
    if (known.has(skillId)) continue;
    rows.push({
      id: skillId,
      name: skillId,
      category: "user-created",
      description: "",
      updated: "",
      enabled: false,
      provenance: "user-created",
      visibility: visibilityMap.get(skillId)?.visibility ?? "private",
      sharedOrgIds: visibilityMap.get(skillId)?.sharedOrgIds ?? [],
      requestedByUserId: entry.requestedByUserId,
      publicationStatus: entry.status,
    });
  }

  const q = (options.q ?? "").trim().toLowerCase();
  const filtered = rows.filter((row) => {
    if (options.visibility && row.visibility !== options.visibility) return false;
    if (options.provenance && row.provenance !== options.provenance) return false;
    if (!q) return true;
    return row.id.toLowerCase().includes(q)
      || row.name.toLowerCase().includes(q)
      || row.category.toLowerCase().includes(q)
      || row.description.toLowerCase().includes(q);
  });

  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);
  const byVisibility: Record<string, number> = {};
  for (const row of rows) byVisibility[row.visibility] = (byVisibility[row.visibility] ?? 0) + 1;

  return {
    items: filtered.slice(offset, offset + limit),
    total: filtered.length,
    counts: {
      system: rows.filter((row) => row.provenance === "system").length,
      userCreated: rows.filter((row) => row.provenance === "user-created").length,
      byVisibility,
    },
    notice: "enabled 是本地目录登记状态，不代表技能包已部署、可执行或已对外发布。",
  };
}

export async function listPublicationRequests(status?: string) {
  const where = status && ["pending", "approved", "rejected"].includes(status)
    ? { status }
    : undefined;
  const [items, pending] = await Promise.all([
    prisma.skillPublicationRequest.findMany({ where, orderBy: { createdAt: "desc" }, take: 200 }),
    prisma.skillPublicationRequest.count({ where: { status: "pending" } }),
  ]);
  return { items, pending };
}

export class PublicationNotFound extends Error {
  constructor() {
    super("publication_request_not_found");
    this.name = "PublicationNotFound";
  }
}

export async function decidePublicationRequest(
  tx: Prisma.TransactionClient,
  input: { id: string; decision: "approve" | "reject"; note: string; adminUserId: string },
) {
  const row = await tx.skillPublicationRequest.findUnique({ where: { id: input.id } });
  if (!row) throw new PublicationNotFound();
  const status = input.decision === "approve" ? "approved" : "rejected";
  if (row.status !== "pending") {
    // 已决策的申请不重新决策，直接返回当前状态（幂等重放）。
    return { request: row, replayed: true };
  }
  const updated = await tx.skillPublicationRequest.update({
    where: { id: input.id },
    data: { status, decisionNote: input.note.slice(0, 500), decidedByAdminId: input.adminUserId, decidedAt: new Date() },
  });
  if (input.decision === "approve") {
    // 批准后把可见性提到 org（对外可见），共享范围由调用方另行配置。
    const key = `${VISIBILITY_KEY_PREFIX}${row.skillId}`;
    const afterJson = JSON.stringify({ visibility: "org", sharedOrgIds: [] });
    const prior = await tx.platformConfig.findUnique({ where: { namespace_key: { namespace: SKILL_NAMESPACE, key } } });
    const version = (prior?.version ?? 0) + 1;
    if (prior) {
      await tx.platformConfig.update({
        where: { namespace_key: { namespace: SKILL_NAMESPACE, key } },
        data: { valueJson: afterJson, version, updatedByAdminId: input.adminUserId },
      });
    } else {
      await tx.platformConfig.create({
        data: { namespace: SKILL_NAMESPACE, key, valueJson: afterJson, version, updatedByAdminId: input.adminUserId },
      });
    }
    await tx.platformConfigChange.create({
      data: {
        namespace: SKILL_NAMESPACE,
        key,
        requestId: `skill-publish-${row.id}`,
        version,
        beforeJson: prior?.valueJson ?? "null",
        afterJson,
        reason: `发布申请 ${row.id} 批准`,
        adminUserId: input.adminUserId,
      },
    });
  }
  return { request: updated, replayed: false };
}

/* ---------------------------------------------------------------- *
 * 同步元数据：本地索引摘要，不宣称与远端技能仓同步
 * ---------------------------------------------------------------- */

export function localSkillDigest(): string {
  const hash = createHash("sha256");
  for (const skill of [...BIOAGENT_SKILLS].sort((a, b) => a.id.localeCompare(b.id))) {
    hash.update(`${skill.id}\u0000${skill.updated}\u0000${skill.enabled ? 1 : 0}\n`);
  }
  return hash.digest("hex");
}

export async function readSyncMetadata() {
  const row = await prisma.platformConfig.findUnique({
    where: { namespace_key: { namespace: SKILL_NAMESPACE, key: SYNC_METADATA_KEY } },
    select: { valueJson: true, version: true, updatedAt: true },
  });
  let stored: Record<string, unknown> = {};
  if (row) {
    try {
      const parsed = JSON.parse(row.valueJson) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed as Record<string, unknown>;
    } catch {
      stored = {};
    }
  }
  const local = { digest: localSkillDigest(), count: BIOAGENT_SKILLS.length };
  return {
    local,
    recorded: stored,
    /** 记录的摘要与当前本地索引不一致 → 索引已变，元数据待重新同步 */
    stale: typeof stored.digest === "string" ? stored.digest !== local.digest : true,
    version: row?.version ?? 0,
    recordedAt: row?.updatedAt.toISOString() ?? null,
    notice: "该摘要只覆盖本地技能索引，不代表从上游技能仓拉取过任何内容。",
  };
}

export async function recordSyncMetadata(tx: Prisma.TransactionClient, adminUserId: string) {
  const digest = localSkillDigest();
  const key = SYNC_METADATA_KEY;
  const prior = await tx.platformConfig.findUnique({ where: { namespace_key: { namespace: SKILL_NAMESPACE, key } } });
  // 幂等判定只看摘要：syncedAt 每次都变，用它判等会让每次调用都算“有变更”。
  if (prior) {
    try {
      const parsed = JSON.parse(prior.valueJson) as { digest?: unknown };
      if (parsed?.digest === digest) return { digest, changed: false, version: prior.version };
    } catch {
      /* 脏 JSON 视为不一致，下面重写 */
    }
  }
  const afterJson = JSON.stringify({ digest, count: BIOAGENT_SKILLS.length, syncedAt: new Date().toISOString(), scope: "local-index" });
  const version = (prior?.version ?? 0) + 1;
  if (prior) {
    await tx.platformConfig.update({
      where: { namespace_key: { namespace: SKILL_NAMESPACE, key } },
      data: { valueJson: afterJson, version, updatedByAdminId: adminUserId },
    });
  } else {
    await tx.platformConfig.create({
      data: { namespace: SKILL_NAMESPACE, key, valueJson: afterJson, version, updatedByAdminId: adminUserId },
    });
  }
  await tx.platformConfigChange.create({
    data: {
      namespace: SKILL_NAMESPACE,
      key,
      requestId: `skill-sync-${digest.slice(0, 12)}-v${version}`,
      version,
      beforeJson: prior?.valueJson ?? "null",
      afterJson,
      reason: "重算本地技能索引摘要",
      adminUserId,
    },
  });
  return { digest, changed: true, version };
}

/* ---------------------------------------------------------------- *
 * 共享授权
 * ---------------------------------------------------------------- */

export type SharedAccessDoc = { sharedOrgIds: string[]; skillIds: string[] };

export async function readSharedAccess(): Promise<{ doc: SharedAccessDoc; version: number; isDefault: boolean }> {
  const row = await prisma.platformConfig.findUnique({
    where: { namespace_key: { namespace: SKILL_NAMESPACE, key: SHARED_ACCESS_KEY } },
    select: { valueJson: true, version: true },
  });
  if (!row) return { doc: { sharedOrgIds: [], skillIds: [] }, version: 0, isDefault: true };
  try {
    const parsed = JSON.parse(row.valueJson) as Record<string, unknown>;
    const sharedOrgIds = Array.isArray(parsed.sharedOrgIds) ? parsed.sharedOrgIds.filter((v): v is string => typeof v === "string") : [];
    const skillIds = Array.isArray(parsed.skillIds) ? parsed.skillIds.filter((v): v is string => typeof v === "string") : [];
    return { doc: { sharedOrgIds, skillIds }, version: row.version, isDefault: false };
  } catch {
    return { doc: { sharedOrgIds: [], skillIds: [] }, version: row.version, isDefault: false };
  }
}

export async function writeSharedAccess(
  tx: Prisma.TransactionClient,
  input: { sharedOrgIds: string[]; skillIds: string[]; adminUserId: string },
) {
  const afterJson = JSON.stringify({ sharedOrgIds: input.sharedOrgIds.slice(0, 200), skillIds: input.skillIds.slice(0, 500) });
  const key = SHARED_ACCESS_KEY;
  const prior = await tx.platformConfig.findUnique({ where: { namespace_key: { namespace: SKILL_NAMESPACE, key } } });
  const version = (prior?.version ?? 0) + 1;
  if (prior) {
    await tx.platformConfig.update({
      where: { namespace_key: { namespace: SKILL_NAMESPACE, key } },
      data: { valueJson: afterJson, version, updatedByAdminId: input.adminUserId },
    });
  } else {
    await tx.platformConfig.create({
      data: { namespace: SKILL_NAMESPACE, key, valueJson: afterJson, version, updatedByAdminId: input.adminUserId },
    });
  }
  await tx.platformConfigChange.create({
    data: {
      namespace: SKILL_NAMESPACE,
      key,
      requestId: `skill-share-v${version}-${Date.now()}`,
      version,
      beforeJson: prior?.valueJson ?? "null",
      afterJson,
      reason: "更新系统技能共享授权",
      adminUserId: input.adminUserId,
    },
  });
  return { version };
}

/* ---------------------------------------------------------------- *
 * 系统技能目录：导入来源登记
 * ---------------------------------------------------------------- */

export type FolderImportRecord = {
  path: string;
  fileCount: number;
  files: string[];
  adminUserId: string;
  importedAt: string;
};

/** 允许导入的根目录。未配置时一律拒绝——不做任意路径读取。 */
export function allowedImportRoots(): string[] {
  const raw = (process.env.BIOGENIUS_SKILL_IMPORT_ROOTS || "").trim();
  if (!raw) return [];
  return raw.split(/[;,]/).map((item) => item.trim()).filter(Boolean);
}

export class ImportRootNotConfigured extends Error {
  constructor() {
    super("skill_import_root_not_configured");
    this.name = "ImportRootNotConfigured";
  }
}

export class ImportPathRejected extends Error {
  constructor(readonly reason: "outside_allowed_roots" | "not_a_directory" | "not_found") {
    super(reason);
    this.name = "ImportPathRejected";
  }
}

/** 在允许的根目录下枚举 `*.md` 技能文件（只读，不搬文件）。 */
export function scanSkillFolder(inputPath: string): { resolvedPath: string; files: string[] } {
  const roots = allowedImportRoots();
  if (roots.length === 0) throw new ImportRootNotConfigured();
  if (!isAbsolute(inputPath)) throw new ImportPathRejected("not_found");

  let resolvedPath: string;
  try {
    resolvedPath = realpathSync(inputPath);
  } catch {
    throw new ImportPathRejected("not_found");
  }
  if (!statSync(resolvedPath).isDirectory()) throw new ImportPathRejected("not_a_directory");

  const inside = roots.some((root) => {
    let realRoot: string;
    try {
      realRoot = realpathSync(resolve(root));
    } catch {
      return false;
    }
    const rel = relative(realRoot, resolvedPath);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  });
  if (!inside) throw new ImportPathRejected("outside_allowed_roots");

  const files: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 2 || files.length >= 500) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) files.push(relative(resolvedPath, full).split("\\").join("/"));
    }
  };
  walk(resolvedPath, 0);
  return { resolvedPath, files: files.sort() };
}

export async function readFolderImports(): Promise<FolderImportRecord[]> {
  const row = await prisma.platformConfig.findUnique({
    where: { namespace_key: { namespace: SKILL_NAMESPACE, key: IMPORT_LOG_KEY } },
    select: { valueJson: true },
  });
  if (!row) return [];
  try {
    const parsed = JSON.parse(row.valueJson) as unknown;
    return Array.isArray(parsed) ? (parsed as FolderImportRecord[]) : [];
  } catch {
    return [];
  }
}

export async function recordFolderImport(
  tx: Prisma.TransactionClient,
  input: { record: FolderImportRecord },
) {
  const existing = await tx.platformConfig.findUnique({
    where: { namespace_key: { namespace: SKILL_NAMESPACE, key: IMPORT_LOG_KEY } },
  });
  const prior: FolderImportRecord[] = (() => {
    if (!existing) return [];
    try {
      const parsed = JSON.parse(existing.valueJson) as unknown;
      return Array.isArray(parsed) ? (parsed as FolderImportRecord[]) : [];
    } catch {
      return [];
    }
  })();
  const afterJson = JSON.stringify([input.record, ...prior].slice(0, 50));
  const version = (existing?.version ?? 0) + 1;
  if (existing) {
    await tx.platformConfig.update({
      where: { namespace_key: { namespace: SKILL_NAMESPACE, key: IMPORT_LOG_KEY } },
      data: { valueJson: afterJson, version, updatedByAdminId: input.record.adminUserId },
    });
  } else {
    await tx.platformConfig.create({
      data: { namespace: SKILL_NAMESPACE, key: IMPORT_LOG_KEY, valueJson: afterJson, version, updatedByAdminId: input.record.adminUserId },
    });
  }
  await tx.platformConfigChange.create({
    data: {
      namespace: SKILL_NAMESPACE,
      key: IMPORT_LOG_KEY,
      requestId: `skill-import-${version}-${Date.now()}`,
      version,
      beforeJson: existing?.valueJson ?? "null",
      afterJson,
      reason: `登记技能目录导入来源 ${input.record.path}`.slice(0, 200),
      adminUserId: input.record.adminUserId,
    },
  });
  return { version, fileCount: input.record.fileCount };
}
