/** Candidate TEST adapter only. No production import or endpoint. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export const namespace = 'flags';
export const key = 'agent-runs.admission.global';
export type Operation = { kind: 'publish' | 'rollback'; requestId: string; expectedVersion: number; reason: string; value?: { enabled: boolean }; targetId?: string };
type Credential = { kind: 'browser' | 'cli'; hash: string; adminId: string };
// Generated clients live only in temp directories, so no static generated type import.
type Client = any;
function policy(value: unknown): value is { enabled: boolean } {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && typeof (value as any).enabled === 'boolean';
}
export async function selectCredential(req: Request): Promise<Credential> {
  const auth = await import('../../src/lib/auth');
  const cli = await auth.resolveOpsCliAdmin(req);
  if (cli) {
    if (cli.role !== 'super') throw new Error('forbidden');
    return { kind: 'cli', hash: auth.hashSessionToken(req.headers.get(auth.OPS_CLI_TOKEN_HEADER)!), adminId: cli.id };
  }
  const browser = await auth.resolveAdmin(req);
  if (!browser || browser.role !== 'super') throw new Error('forbidden');
  const token = auth.parseCookies(req)[auth.OPS_COOKIE] || req.headers.get('x-ops-token')!;
  return { kind: 'browser', hash: auth.hashSessionToken(token), adminId: browser.id };
}
async function authorize(tx: Client, credential: Credential) {
  const row = await (credential.kind === 'cli' ? tx.opsSession : tx.adminSession).findUnique({ where: { tokenHash: credential.hash }, include: { admin: true } });
  if (!row || row.adminUserId !== credential.adminId || row.revokedAt || row.expiresAt.getTime() <= Date.now() || !row.admin.active || row.admin.role !== 'super') throw new Error('forbidden');
}
async function readiness(tx: Client) {
  const [create, install] = (await readFile('tests/fixtures/t35-governance-upgrade.sql', 'utf8')).split('-- INSTALL AFTER RENAME');
  const rows = await tx.$queryRawUnsafe("SELECT type,name,sql FROM sqlite_master WHERE tbl_name='PlatformConfigChange'");
  const expected = [create.trim().replace('PlatformConfigChange_v2', '"PlatformConfigChange"'), ...install.trim().split(/\r?\n(?=CREATE )/), 'CREATE UNIQUE INDEX PlatformConfigChange_requestId_key ON PlatformConfigChange(requestId)'].map(s => s.trim().replace(/;$/, ''));
  if (rows.filter((row: any) => row.sql !== null).length !== expected.length || expected.some(sql => !rows.some((row: any) => row.sql === sql))) throw new Error('schema_not_ready');
}
export async function writeOperation(db: Client, credential: Credential, input: Operation, hooks: { afterFence?: (tx: Client) => Promise<void>; beforeFinalAuth?: () => Promise<void> } = {}) {
  if (!input || !['publish','rollback'].includes(input.kind) || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$/.test(input.requestId) || !Number.isInteger(input.expectedVersion) || input.expectedVersion < 0 || input.expectedVersion >= 2147483647 || typeof input.reason !== 'string' || input.reason.length > 500 || input.reason.trim().length < 8) throw new Error('invalid_operation');
  if (input.kind === 'publish' ? !policy(input.value) || input.targetId !== undefined : typeof input.targetId !== 'string' || input.targetId.length === 0 || input.targetId.length > 120 || input.value !== undefined) throw new Error('invalid_operation');
  return await db.$transaction(async (tx: Client) => {
    // Prisma's own BEGIN IMMEDIATE is the write fence, including readonly replay.
    await readiness(tx);
    await authorize(tx, credential);
    if (hooks.afterFence) await hooks.afterFence(tx);
    const prior = await tx.platformConfigChange.findUnique({ where: { requestId: input.requestId } });
    let target = null;
    let value = input.value;
    if (input.kind === 'rollback') {
      target = await tx.platformConfigChange.findUnique({ where: { id: input.targetId } });
      if (!target || target.namespace !== namespace || target.key !== key || target.version > input.expectedVersion || target.afterJson.length > 16000) throw new Error('invalid_target');
      value = JSON.parse(target.afterJson);
    }
    if (!policy(value)) throw new Error('invalid_policy');
    const afterJson = JSON.stringify({ enabled: value.enabled });
    const digest = createHash('sha256').update(JSON.stringify({ kind: input.kind, namespace, key, actor: credential.adminId, expected: input.expectedVersion, reason: input.reason.trim(), targetId: target?.id ?? null, targetVersion: target?.version ?? null, value })).digest('hex');
    if (prior) {
      if (prior.requestPayloadHash !== digest || prior.operationKind !== input.kind || prior.adminUserId !== credential.adminId) throw new Error('idempotency_conflict');
    } else {
      const current = await tx.platformConfig.findUnique({ where: { namespace_key: { namespace, key } } });
      if ((current?.version ?? 0) !== input.expectedVersion) throw new Error('version_conflict');
      const version = input.expectedVersion + 1;
      await tx.platformConfig.upsert({ where: { namespace_key: { namespace, key } }, create: { namespace, key, valueJson: afterJson, version, updatedByAdminId: credential.adminId }, update: { valueJson: afterJson, version, updatedByAdminId: credential.adminId } });
      await tx.platformConfigChange.create({ data: { namespace, key, requestId: input.requestId, version, beforeJson: current?.valueJson ?? 'null', afterJson, reason: input.reason.trim(), adminUserId: credential.adminId, operationKind: input.kind, expectedVersion: input.expectedVersion, rollbackTargetChangeId: target?.id ?? null, requestPayloadHash: digest } });
    }
    if (hooks.beforeFinalAuth) await hooks.beforeFinalAuth();
    await authorize(tx, credential);
    await tx.opsAudit.create({ data: { adminUserId: credential.adminId, action: 'test.t35.' + (prior ? 'replay' : input.kind), note: input.requestId } });
    // Natural expiry is checked above, NOT guaranteed to remain valid at commit.
    return { replay: !!prior, version: prior?.version ?? input.expectedVersion + 1 };
  }, { timeout: 15000 });
}
