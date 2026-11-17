/**
 * 外部 API key（`/api/users/me/external-api-keys`）。
 *
 * 口径：**明文只在创建响应里出现一次**。库里存两样东西：
 *   - `keyPrefix`：前 12 个字符，列表里用来辨认（`bgx_ab12cd34ef`）
 *   - `keyHash`：整串的 sha256，校验时用
 *
 * 不做「可再次查看」的密文存储——那等于把长期凭据放在被读接口后面。
 * 丢了就重新签发，旧的显式吊销。
 */

import { createHash, randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

export const API_KEY_SCOPES = ["tasks:read", "tasks:write", "files:read", "files:write", "results:read"] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const MAX_ACTIVE_KEYS = 10;
const KEY_PREFIX = "bgx_";
const PREFIX_SHOWN = 12;

export function hashApiKey(key: string) {
  return createHash("sha256").update(key).digest("hex");
}

export type ApiKeyRow = {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: ApiKeyScope[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

function parseScopes(json: string): ApiKeyScope[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is ApiKeyScope => (API_KEY_SCOPES as readonly string[]).includes(item as string));
  } catch {
    return [];
  }
}

function toRow(row: {
  id: string;
  name: string;
  keyPrefix: string;
  scopesJson: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}): ApiKeyRow {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.keyPrefix,
    scopes: parseScopes(row.scopesJson),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listApiKeys(userId: string) {
  const rows = await prisma.userExternalApiKey.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return {
    items: rows.map(toRow),
    activeCount: rows.filter((row) => !row.revokedAt).length,
    maxActive: MAX_ACTIVE_KEYS,
    scopes: API_KEY_SCOPES,
  };
}

export class ApiKeyInvalid extends Error {
  constructor(readonly reason: string, readonly status = 400) {
    super(reason);
    this.name = "ApiKeyInvalid";
  }
}

export async function createApiKey(
  tx: Prisma.TransactionClient,
  userId: string,
  input: { name: string; scopes?: string[] },
) {
  const name = input.name.trim();
  if (!name || name.length > 60) throw new ApiKeyInvalid("invalid_name");
  const scopes = (input.scopes ?? ["tasks:read"]).filter((scope): scope is ApiKeyScope =>
    (API_KEY_SCOPES as readonly string[]).includes(scope));
  if (scopes.length === 0) throw new ApiKeyInvalid("invalid_scopes");

  const active = await tx.userExternalApiKey.count({ where: { userId, revokedAt: null } });
  if (active >= MAX_ACTIVE_KEYS) throw new ApiKeyInvalid("too_many_active_keys", 409);

  const secret = randomBytes(24).toString("base64url");
  const key = `${KEY_PREFIX}${randomBytes(4).toString("hex")}_${secret}`;
  const created = await tx.userExternalApiKey.create({
    data: {
      userId,
      name,
      keyPrefix: key.slice(0, PREFIX_SHOWN),
      keyHash: hashApiKey(key),
      scopesJson: JSON.stringify(scopes),
    },
  });
  return { key, row: toRow(created) };
}

export async function revokeApiKey(tx: Prisma.TransactionClient, userId: string, id: string) {
  const row = await tx.userExternalApiKey.findUnique({ where: { id } });
  if (!row || row.userId !== userId) throw new ApiKeyInvalid("not_found", 404);
  if (row.revokedAt) return { id, revokedAt: row.revokedAt.toISOString(), replayed: true };
  const updated = await tx.userExternalApiKey.update({ where: { id }, data: { revokedAt: new Date() } });
  return { id, revokedAt: updated.revokedAt?.toISOString() ?? null, replayed: false };
}

/** 供 API 入口校验用：返回 key 记录或 null。调用方不得把整串打进日志。 */
export async function resolveApiKey(key: string) {
  if (!key.startsWith(KEY_PREFIX)) return null;
  const row = await prisma.userExternalApiKey.findUnique({ where: { keyHash: hashApiKey(key) } });
  if (!row || row.revokedAt) return null;
  return { userId: row.userId, id: row.id, scopes: parseScopes(row.scopesJson) };
}
