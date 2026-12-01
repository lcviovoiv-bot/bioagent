/**
 * 云存储连接态的持久化。不改 schema：复用既有 `IntegrationCredential`
 * （`userId + integrationKey` 唯一），`integrationKey = "cloud:<provider>"`，
 * 令牌用 `sealSecret`（AES-256-GCM，密钥只在环境里）封存。
 *
 * 为什么用 `IntegrationCredential` 而不是新表：`prisma/schema.prisma` 不在
 * 本分支的写入范围（多 agent 并行）；新表只能进
 * `prisma/migrations-draft/A06.prisma.snippet` 等 INT 合并。这里的字段语义
 * 恰好吻合（凭据 + 状态 + 最近测试时间），换表只需替换本文件。
 */
import { prisma } from "@/lib/db";
import { openSecret, sealSecret, settingsSecretConfigured } from "@/lib/settings/secrets";

import { CLOUD_PROVIDERS, isCloudProvider, type CloudConnectionView, type CloudProviderId } from "./types";

const KEY_PREFIX = "cloud:";

export type StoredConnection = {
  accessToken: string;
  refreshToken?: string;
  accountEmail: string;
  connectedAt: string;
};

function integrationKey(provider: CloudProviderId): string {
  return `${KEY_PREFIX}${provider}`;
}

function fromKey(key: string): CloudProviderId | null {
  if (!key.startsWith(KEY_PREFIX)) return null;
  const provider = key.slice(KEY_PREFIX.length);
  return isCloudProvider(provider) ? provider : null;
}

/**
 * 读出全部 provider 的连接态。**永远返回 4 条**（含未连接的），因为上游
 * `connections` 的消费方是按 provider 渲染 Tab 的：缺一条等于少一个 Tab。
 */
export async function listConnections(userId: string): Promise<CloudConnectionView[]> {
  const rows = await prisma.integrationCredential.findMany({
    where: { userId, integrationKey: { startsWith: KEY_PREFIX } },
    select: { integrationKey: true, sealedKey: true },
  });
  const byProvider = new Map<CloudProviderId, string>();
  for (const row of rows) {
    const provider = fromKey(row.integrationKey);
    if (!provider) continue;
    byProvider.set(provider, row.sealedKey);
  }
  return CLOUD_PROVIDERS.map((provider) => {
    const sealed = byProvider.get(provider.id);
    if (!sealed) return { provider: provider.id, connected: false, account_email: "" };
    const opened = openConnection(sealed);
    // 打不开（密钥换过/被截断）就等于没连：`connected` 必须是布尔真值，
    // 不能靠「行存在」推断，否则前端会显示已连接却每次导入都 401。
    if (!opened) return { provider: provider.id, connected: false, account_email: "" };
    return { provider: provider.id, connected: true, account_email: opened.accountEmail };
  });
}

export function openConnection(sealed: string): StoredConnection | null {
  if (!settingsSecretConfigured()) return null;
  const raw = openSecret(sealed);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredConnection>;
    if (typeof parsed?.accessToken !== "string" || !parsed.accessToken) return null;
    return {
      accessToken: parsed.accessToken,
      refreshToken: typeof parsed.refreshToken === "string" ? parsed.refreshToken : undefined,
      accountEmail: typeof parsed.accountEmail === "string" ? parsed.accountEmail : "",
      connectedAt: typeof parsed.connectedAt === "string" ? parsed.connectedAt : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

/** 单个 provider 的连接（拿不到令牌就返回 null —— 调用方按「未连接」处理）。 */
export async function readConnection(userId: string, provider: CloudProviderId): Promise<StoredConnection | null> {
  const row = await prisma.integrationCredential.findUnique({
    where: { userId_integrationKey: { userId, integrationKey: integrationKey(provider) } },
    select: { sealedKey: true },
  });
  return row ? openConnection(row.sealedKey) : null;
}

export function sealConnection(connection: StoredConnection): string {
  return sealSecret(JSON.stringify(connection));
}

/** 保存/刷新一个连接（OAuth 回调落地时调用）。 */
export async function saveConnection(userId: string, provider: CloudProviderId, connection: StoredConnection) {
  const sealedKey = sealConnection(connection);
  return prisma.integrationCredential.upsert({
    where: { userId_integrationKey: { userId, integrationKey: integrationKey(provider) } },
    create: {
      userId,
      integrationKey: integrationKey(provider),
      sealedKey,
      keyHint: connection.accountEmail.slice(0, 40),
      status: "connected",
      testedAt: new Date(),
    },
    update: {
      sealedKey,
      keyHint: connection.accountEmail.slice(0, 40),
      status: "connected",
      testedAt: new Date(),
    },
  });
}

/** 断开：删行，不留在「已撤销但还显示已连接」的中间态。 */
export async function deleteConnection(userId: string, provider: CloudProviderId): Promise<void> {
  await prisma.integrationCredential.deleteMany({
    where: { userId, integrationKey: integrationKey(provider) },
  });
}
