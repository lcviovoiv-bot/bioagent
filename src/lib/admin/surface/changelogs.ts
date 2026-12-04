/**
 * 更新日志治理（`/api/admin/changelogs*`）。
 *
 * 上游这一组是「发布说明」的后台：列表、导入记录、附件上传地址。
 * 我们的落点是 `ChangelogEntry` / `ChangelogImport` 两张表，附件走本地对象存储的
 * 预签名上传（`createPresignedUpload`），库里只存 objectKey 与元数据。
 *
 * 刻意不做的事：
 *   - 不从 URL 抓取导入。服务端按管理员给的地址发请求是 SSRF 面，收益却只是
 *     “少点一次上传”。`sourceKind: "url"` 会被明确拒绝并给出原因，导入只接受
 *     客户端解析好的条目（file）或内部 API 载荷（api）。
 */

import { createHash } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { createPresignedUpload } from "@/lib/object-store";

export const CHANGELOG_STATUSES = ["draft", "published", "archived"] as const;
export type ChangelogStatus = (typeof CHANGELOG_STATUSES)[number];

export type ChangelogAsset = { name: string; objectKey: string; bytes: number; contentType: string };

export type ChangelogInput = {
  slug?: string;
  title: string;
  summary?: string;
  bodyMarkdown?: string;
  version?: string;
  status?: ChangelogStatus;
  assets?: ChangelogAsset[];
};

function slugify(title: string) {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (ascii) return ascii.slice(0, 80);
  // 全中文标题没有可用 slug：用内容摘要兜底，仍然是稳定值。
  return `entry-${createHash("sha256").update(title).digest("hex").slice(0, 10)}`;
}

function parseAssets(json: string): ChangelogAsset[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is ChangelogAsset =>
      Boolean(item) && typeof item === "object"
      && typeof (item as ChangelogAsset).objectKey === "string"
      && typeof (item as ChangelogAsset).name === "string");
  } catch {
    return [];
  }
}

export type ChangelogRow = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  version: string;
  status: string;
  assets: ChangelogAsset[];
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  bodyMarkdown?: string;
};

function toRow(entry: {
  id: string;
  slug: string;
  title: string;
  summary: string;
  bodyMarkdown: string;
  version: string;
  status: string;
  assetsJson: string;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}, includeBody: boolean): ChangelogRow {
  const row: ChangelogRow = {
    id: entry.id,
    slug: entry.slug,
    title: entry.title,
    summary: entry.summary,
    version: entry.version,
    status: entry.status,
    assets: parseAssets(entry.assetsJson),
    publishedAt: entry.publishedAt?.toISOString() ?? null,
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
  };
  if (includeBody) row.bodyMarkdown = entry.bodyMarkdown;
  return row;
}

export async function listChangelogs(options: { status?: string; limit?: number; offset?: number } = {}) {
  const status = options.status && (CHANGELOG_STATUSES as readonly string[]).includes(options.status)
    ? options.status
    : undefined;
  const where = status ? { status } : undefined;
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);
  const [rows, total, byStatus] = await Promise.all([
    prisma.changelogEntry.findMany({
      where,
      orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
      skip: offset,
      take: limit,
    }),
    prisma.changelogEntry.count({ where }),
    prisma.changelogEntry.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  return {
    items: rows.map((row) => toRow(row, false)),
    total,
    counts: Object.fromEntries(byStatus.map((group) => [group.status, group._count._all])),
  };
}

export async function getChangelog(slug: string) {
  const row = await prisma.changelogEntry.findUnique({ where: { slug } });
  return row ? toRow(row, true) : null;
}

export async function createChangelog(
  tx: Prisma.TransactionClient,
  input: ChangelogInput & { adminUserId: string },
) {
  const title = input.title.trim();
  if (!title) throw new ChangelogInvalid("title_required");
  const status: ChangelogStatus = input.status && (CHANGELOG_STATUSES as readonly string[]).includes(input.status)
    ? input.status
    : "draft";
  const slug = (input.slug?.trim() || slugify(title)).replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]/g, "-").slice(0, 120);
  const assets = (input.assets ?? []).slice(0, 20);
  return tx.changelogEntry.create({
    data: {
      slug,
      title: title.slice(0, 200),
      summary: (input.summary ?? "").slice(0, 500),
      bodyMarkdown: (input.bodyMarkdown ?? "").slice(0, 200_000),
      version: (input.version ?? "").slice(0, 40),
      status,
      assetsJson: JSON.stringify(assets),
      publishedAt: status === "published" ? new Date() : null,
      createdByAdminId: input.adminUserId,
      updatedByAdminId: input.adminUserId,
    },
  });
}

export class ChangelogInvalid extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "ChangelogInvalid";
  }
}

export async function updateChangelog(
  tx: Prisma.TransactionClient,
  input: {
    slug: string;
    title?: string;
    summary?: string;
    bodyMarkdown?: string;
    version?: string;
    status?: ChangelogStatus;
    adminUserId: string;
  },
) {
  const existing = await tx.changelogEntry.findUnique({ where: { slug: input.slug } });
  if (!existing) throw new ChangelogInvalid("not_found");
  const status = input.status ?? (existing.status as ChangelogStatus);
  const data: Prisma.ChangelogEntryUpdateInput = { updatedByAdminId: input.adminUserId, status };
  if (input.title !== undefined) data.title = input.title.slice(0, 200);
  if (input.summary !== undefined) data.summary = input.summary.slice(0, 500);
  if (input.bodyMarkdown !== undefined) data.bodyMarkdown = input.bodyMarkdown.slice(0, 200_000);
  if (input.version !== undefined) data.version = input.version.slice(0, 40);
  if (input.status === "published" && !existing.publishedAt) data.publishedAt = new Date();
  if (input.status === "draft") data.publishedAt = null;
  return tx.changelogEntry.update({ where: { slug: input.slug }, data });
}

export async function listChangelogImports(limit = 50) {
  const [items, total] = await Promise.all([
    prisma.changelogImport.findMany({ orderBy: { createdAt: "desc" }, take: Math.min(Math.max(limit, 1), 200) }),
    prisma.changelogImport.count(),
  ]);
  return { items, total };
}

export type ImportEntryInput = { title: string; summary?: string; bodyMarkdown?: string; version?: string; status?: ChangelogStatus };

/**
 * 导入一批条目。逐条独立事务式写入（同一 tx 内），重复 slug 记为 skipped，
 * 整体结果落 `ChangelogImport` 作为可追溯的作业记录。
 */
export async function runChangelogImport(
  tx: Prisma.TransactionClient,
  input: {
    sourceKind: "file" | "api" | "url";
    sourceRef: string;
    entries: ImportEntryInput[];
    adminUserId: string;
  },
) {
  if (input.sourceKind === "url") throw new ChangelogInvalid("url_import_disabled_use_file_upload");
  const imports = await tx.changelogImport.create({
    data: {
      sourceKind: input.sourceKind,
      sourceRef: input.sourceRef.slice(0, 300),
      status: "pending",
      adminUserId: input.adminUserId,
    },
  });

  let imported = 0;
  let skipped = 0;
  const errors: string[] = [];
  for (const entry of input.entries.slice(0, 500)) {
    const title = (entry.title ?? "").trim();
    if (!title) {
      skipped += 1;
      continue;
    }
    const slug = slugify(title);
    const existing = await tx.changelogEntry.findUnique({ where: { slug } });
    if (existing) {
      skipped += 1;
      continue;
    }
    try {
      const status: ChangelogStatus = entry.status === "published" ? "published" : "draft";
      await tx.changelogEntry.create({
        data: {
          slug,
          title: title.slice(0, 200),
          summary: (entry.summary ?? "").slice(0, 500),
          bodyMarkdown: (entry.bodyMarkdown ?? "").slice(0, 200_000),
          version: (entry.version ?? "").slice(0, 40),
          status,
          publishedAt: status === "published" ? new Date() : null,
          createdByAdminId: input.adminUserId,
          updatedByAdminId: input.adminUserId,
        },
      });
      imported += 1;
    } catch {
      skipped += 1;
      if (errors.length < 10) errors.push(title);
    }
  }

  const updated = await tx.changelogImport.update({
    where: { id: imports.id },
    data: {
      status: imported > 0 || skipped > 0 ? "imported" : "failed",
      importedCount: imported,
      skippedCount: skipped,
      error: errors.join("; ").slice(0, 500),
      finishedAt: new Date(),
    },
  });
  return { job: updated, imported, skipped, failedTitles: errors };
}

/** 附件上传地址：本地对象存储，库里只落 objectKey。 */
export async function changelogAssetUpload(input: {
  req: Request;
  adminUserId: string;
  filename: string;
  sizeBytes: number;
  contentType: string;
}) {
  const safeName = input.filename.replace(/[^\w.\-\u4e00-\u9fa5]/g, "_").slice(0, 120) || "asset";
  const allowedType = /^(image\/|application\/pdf|text\/|application\/json|application\/zip)/i.test(input.contentType);
  if (!allowedType) throw new ChangelogInvalid("unsupported_content_type");
  if (input.sizeBytes <= 0 || input.sizeBytes > 25 * 1024 * 1024) throw new ChangelogInvalid("invalid_size");
  return createPresignedUpload({
    req: input.req,
    userId: `admin-${input.adminUserId}`,
    projectId: "changelog",
    datasetId: "changelog-assets",
    filename: safeName,
    sizeBytes: input.sizeBytes,
  });
}
