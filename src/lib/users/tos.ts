import { prisma } from "@/lib/db";
import { newId } from "@/lib/ids";
import { CURRENT_TERMS_VERSION } from "@/lib/legal/terms";

/**
 * 服务条款接受记录（对齐上游 `GET/POST /v2/users/me/tos`）。
 *
 * 数据模型是「用户 × 版本」一行，`UNIQUE(userId, version)`。写入用
 * `INSERT ... ON CONFLICT DO NOTHING`：重复接受是幂等的，且**不刷新**
 * `acceptedAt` —— 合规问的是「你第一次在什么时候同意了这一版」，不是
 * 「你最后一次点按钮是什么时候」。
 *
 * 为什么用 raw SQL 而不是 `prisma.userTosAcceptance`：本仓库的 Prisma Client
 * 是预生成的，新模型在部署 `prisma generate` 之前没有 typed accessor。raw SQL
 * 在生成前后都能跑；`acceptedAt` 传 `Date`，Prisma 的 SQLite 绑定会写成整数
 * 毫秒，typed client 读出来仍是 `Date`。
 */

export type TosAcceptanceSnapshot = {
  currentVersion: string;
  /** 最近一次接受的版本；从未接受过为 null。 */
  acceptedVersion: string | null;
  /** 接受 `acceptedVersion` 的时间；从未接受过为 null。 */
  acceptedAt: Date | null;
  /** 最近接受的版本是否就是当前版本。 */
  needsAcceptance: boolean;
};

type TosRow = { version: string | null; acceptedAt: Date | number | bigint | string | null };

function toDate(value: TosRow["acceptedAt"]): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === "number" || typeof value === "bigint") {
    const ms = Number(value);
    return Number.isFinite(ms) ? new Date(ms) : null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function snapshot(acceptedVersion: string | null, acceptedAt: Date | null): TosAcceptanceSnapshot {
  return {
    currentVersion: CURRENT_TERMS_VERSION,
    acceptedVersion,
    acceptedAt,
    needsAcceptance: acceptedVersion !== CURRENT_TERMS_VERSION,
  };
}

/**
 * 读一个用户自己的接受状态。
 *
 * 只回「最近一次接受」：上游只暴露一个 `acceptedVersion` 字段，历史版本留在
 * 表里但不在这条报文里展开，避免客户端为多版本列表分叉。
 */
export async function loadTosAcceptance(
  userId: string,
  db = prisma,
): Promise<TosAcceptanceSnapshot> {
  const rows = await db.$queryRawUnsafe<TosRow[]>(
    'SELECT "version", "acceptedAt" FROM "UserTosAcceptance" WHERE "userId" = ? ' +
      'ORDER BY "acceptedAt" DESC, rowid DESC LIMIT 1',
    userId,
  );
  const row = rows[0];
  if (!row || typeof row.version !== "string") return snapshot(null, null);
  return snapshot(row.version, toDate(row.acceptedAt));
}

/**
 * 记录一次接受。`version` 必须由调用方校验为当前版本（路由负责 400）。
 * 重复接受不产生第二行、不改首次时间。
 */
export async function recordTosAcceptance(
  userId: string,
  version: string = CURRENT_TERMS_VERSION,
  db = prisma,
): Promise<TosAcceptanceSnapshot> {
  await db.$executeRawUnsafe(
    'INSERT INTO "UserTosAcceptance" ("id", "userId", "version", "acceptedAt") VALUES (?, ?, ?, ?) ' +
      'ON CONFLICT("userId", "version") DO NOTHING',
    newId("tos"),
    userId,
    version,
    new Date(),
  );
  return loadTosAcceptance(userId, db);
}
