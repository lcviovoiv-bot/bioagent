import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { readFile, symlink, unlink, rename, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { run, temporaryPrisma, assertOwner } from './helpers/t35-prisma-harness';
import { key, namespace, selectCredential, writeOperation } from './helpers/t35-prisma-test-writer';

// Portable default: the interpreter name differs per platform. A developer-local
// absolute path here made the suite fail on every Linux host (and it is not a
// path that exists on CI). Override with T35_PYTHON when needed.
const python = process.env.T35_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const childMode = process.argv.includes('--t35-owned-child');
if (!childMode) {
  test('owned subprocess: real Prisma migration, handler gaps and fenced candidate', { timeout: 240000 }, async () => {
    const fixture = await temporaryPrisma();
    let success = false;
    try {
      const alias = fixture.root + '-junction';
      await symlink(fixture.root, alias, 'junction');
      try { await assert.rejects(assertOwner(alias, fixture.env.T35_NONCE), /invalid owned root/); }
      finally { await unlink(alias); }
      const database = path.join(fixture.root, 'owned.sqlite');
      await rename(database, database + '.saved');
      try {
        await writeFile(database, '', { flag: 'wx' });
        await assert.rejects(assertOwner(fixture.root, fixture.env.T35_NONCE), /identity/);
      } finally { await unlink(database); await rename(database + '.saved', database); }
      await assert.rejects(run(process.execPath, ['--import', 'tsx', path.resolve('tests/t35-prisma-api.test.ts'), '--t35-owned-child'], { ...fixture.env, DATABASE_URL: 'file:forbidden.sqlite' }), /AssertionError/);
      const output = await run(process.execPath, ['--import', 'tsx', path.resolve('tests/t35-prisma-api.test.ts'), '--t35-owned-child'], fixture.env);
      console.log(output);
      assert.match(output, /T35_ALL_CHECKS_PASSED/);
      console.log('PASS factory rejects junction/replaced DB and child URL mismatch before connecting');
      success = true;
    } finally { if (success) await fixture.cleanup(); else console.error('Failed synthetic fixture retained:', fixture.root); }
  });
} else {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}

async function main() {
  const root = process.env.T35_ROOT!;
  await assertOwner(root, process.env.T35_NONCE!);
  assert.equal(process.env.DATABASE_URL, `file:${path.join(root, 'owned.sqlite').replaceAll('\\', '/')}`);
  const owner = JSON.parse(await readFile(path.join(root, 'owner.json'), 'utf8'));
  assert.equal(owner.nonce, process.env.T35_NONCE);
  const require = createRequire(import.meta.url);
  const { PrismaClient: Old } = require(path.join(root, 'old-client'));
  const { PrismaClient: New } = require(path.join(root, 'new-client'));
  const queries: string[] = [];
  const options = { datasources: { db: { url: process.env.DATABASE_URL } }, log: [{ emit: 'event', level: 'query' }] };
  const old = new Old(options);
  const db = new New(options);
  const contender = new New(options);
  for (const client of [old, db, contender]) client.$on('query', (event: { query: string }) => queries.push(event.query));
  (globalThis as any).prisma = old;
  const checks: string[] = [];
  const passed = (name: string) => { checks.push(name); console.log('PASS ' + name); };
  const peer = async () => JSON.parse((await run(python, [path.resolve('tests/helpers/t35-sqlite-peer.py')], process.env)).trim());
  try {
    for (const client of [old, db, contender]) {
      const databases = await client.$queryRawUnsafe('PRAGMA database_list');
      assert.equal(databases.length, 1);
      assert.equal(path.resolve(databases[0].file), path.join(root, 'owned.sqlite'));
    }
    assert.equal((await old.$queryRawUnsafe('PRAGMA journal_mode=WAL'))[0].journal_mode, 'wal');
    await assert.rejects(run(python, [path.resolve('tests/helpers/t35-sqlite-peer.py')], { ...process.env, T35_NONCE: 'wrong', PYTHONOPTIMIZE: '1' }), /ownership/);
    assert.equal(JSON.parse((await run(python, [path.resolve('tests/helpers/t35-sqlite-peer.py')], { ...process.env, T35_PEER_PROBE: '1' })).trim()).result, 'isolated');
    await assert.rejects(assertOwner(root, 'wrong'), /identity/);
    passed('owner nonce rejected even Python optimize; ATTACH/VACUUM INTO/extensions denied');
    console.log('ENGINE', await old.$queryRawUnsafe('SELECT sqlite_version() AS version'), 'PRISMA', require(path.join(root, 'old-client/package.json')).version);
    const auth = await import('../src/lib/auth');
    const { PUT } = await import('../src/app/api/ops/biomni/config/route');
    await old.adminUser.create({ data: { id: 'admin', username: 'synthetic-admin', passwordHash: 'synthetic-not-a-password', role: 'super' } });
    const token = 'synthetic-browser-token';
    await old.adminSession.create({ data: { id: 'browser-session', adminUserId: 'admin', tokenHash: auth.hashSessionToken(token), expiresAt: new Date(Date.now() + 3600000) } });
    const headers = { cookie: 'zs_ops=' + token, 'content-type': 'application/json' };
    const body = { namespace, key, value: { enabled: true }, reason: 'synthetic publication', requestId: 'legacy-request-1', expectedVersion: 0 };
    const request = (data: unknown) => new Request('http://test.local/api/ops/biomni/config', { method: 'PUT', headers, body: JSON.stringify(data) });
    assert.equal((await PUT(request(body))).status, 201);
    // Rollback is not implemented. Operation/target metadata used to be read as
    // an ordinary publish and silently ignored, so a client could believe a
    // rollback had been applied; it is now refused before any write happens.
    const rejected = await PUT(request({ ...body, reason: 'different operation reason', rollbackTargetVersion: 999 }));
    assert.equal(rejected.status, 400);
    assert.equal((await rejected.json()).error, 'unsupported_operation');
    assert.equal(await old.platformConfigChange.count({ where: { requestId: body.requestId } }), 1);
    // A replay that disagrees on the reason is a conflict, never a silent 200.
    const drifted = await PUT(request({ ...body, reason: 'different operation reason' }));
    assert.equal(drifted.status, 409);
    assert.equal((await drifted.json()).error, 'idempotency_key_conflict');
    passed('rollback metadata is refused and reason drift conflicts');
    class BodyBarrier extends Request {
      async json() {
        try { assert.equal((await peer()).result, 'revoked'); } catch (error) { console.error('PEER_FAILURE', error); throw error; }
        return { ...body, value: { enabled: false }, expectedVersion: 1, requestId: 'legacy-request-2' };
      }
    }
    // The gate still runs before the body is read, but the publish transaction
    // re-checks the session after writing: a revocation that lands while the
    // body is being parsed now rolls the whole write back instead of slipping
    // through the gate-to-body window.
    assert.equal((await PUT(new BodyBarrier(request(body)))).status, 403);
    // Nothing from the revoked attempt persists — neither the version row nor
    // its audit entry. The only survivors are the first publish above.
    assert.deepEqual(await old.platformConfigChange.findMany({ where: { requestId: 'legacy-request-2' } }), []);
    assert.equal(await old.opsAudit.count({ where: { note: 'legacy-request-2' } }), 0);
    assert.equal(await old.opsAudit.count(), 1);
    passed('revocation during body parsing rolls the publish back; no PUT audit');
    await old.adminSession.update({ where: { id: 'browser-session' }, data: { revokedAt: null } });
    const original = await old.platformConfigChange.findMany({ orderBy: { version: 'asc' } });
    const sql = await readFile('tests/fixtures/t35-governance-upgrade.sql', 'utf8');
    const [create, install] = sql.split('-- INSTALL AFTER RENAME');
    // Triggers contain semicolons: split only at line-start CREATE statements.
    const installation = install.trim().split(/\r?\n(?=CREATE )/);
    const migrate = async (failAfterSwap = false) => old.$transaction(async (tx: any) => {
      const before = await tx.platformConfigChange.findMany({ orderBy: { version: 'asc' } });
      assert.deepEqual(before, original);
      assert.equal((await tx.$queryRawUnsafe('SELECT namespace,key,version,COUNT(*) AS n FROM PlatformConfigChange GROUP BY namespace,key,version HAVING COUNT(*)>1')).length, 0);
      await tx.$executeRawUnsafe(create.trim());
      await tx.$executeRawUnsafe("INSERT INTO PlatformConfigChange_v2 SELECT id,namespace,key,requestId,version,beforeJson,afterJson,reason,adminUserId,createdAt,'legacy',NULL,NULL,NULL FROM PlatformConfigChange");
      await tx.$executeRawUnsafe('DROP TABLE PlatformConfigChange');
      await tx.$executeRawUnsafe('ALTER TABLE PlatformConfigChange_v2 RENAME TO PlatformConfigChange');
      if (failAfterSwap) throw new Error('synthetic_after_swap');
      await tx.$executeRawUnsafe('CREATE UNIQUE INDEX PlatformConfigChange_requestId_key ON PlatformConfigChange(requestId)');
      for (const statement of installation) await tx.$executeRawUnsafe(statement);
      const after = await tx.platformConfigChange.findMany({ orderBy: { version: 'asc' } });
      assert.deepEqual(after, before);
    });
    await assert.rejects(migrate(true), /synthetic_after_swap/);
    assert.deepEqual(await old.platformConfigChange.findMany({ orderBy: { version: 'asc' } }), original);
    assert.equal((await old.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE name='PlatformConfigChange_v2'")).length, 0);
    passed('DDL failure after table swap rolls back original data/table');
    await migrate();
    const migrated = await db.platformConfigChange.findMany({ orderBy: { version: 'asc' } });
    assert.deepEqual(migrated.map(({ operationKind, expectedVersion, rollbackTargetChangeId, requestPayloadHash, ...row }: any) => row), original);
    assert(migrated.every((row: any) => row.operationKind === 'legacy'));
    passed('real original schema rows/columns survive transactional rebuild');
    const objects: any[] = await db.$queryRawUnsafe("SELECT type,name,sql FROM sqlite_master WHERE tbl_name='PlatformConfigChange' ORDER BY name");
    for (const statement of installation) {
      const normalized = statement.trim().replace(/;$/, '');
      assert(objects.some(row => row.sql === normalized), normalized);
    }
    assert(objects.some(row => row.name === 'PlatformConfigChange_requestId_key'));
    assert(objects.some(row => row.type === 'table' && row.sql.includes('length(CAST(requestPayloadHash AS BLOB))=64')));
    const expectedTable = create.trim().replace('PlatformConfigChange_v2', '"PlatformConfigChange"').replace(/;$/, '');
    assert.equal(objects.find(row => row.type === 'table').sql, expectedTable);
    passed('installed trigger/index SQL and hash byte CHECK present');
    const credential = await selectCredential(request(body));
    // Only the first PUT above committed, so the live version is 1.
    const publish = { kind: 'publish' as const, requestId: 'candidate-publish-1', expectedVersion: 1, reason: 'candidate synthetic publication', value: { enabled: true } };
    assert.deepEqual(await writeOperation(db, credential, publish), { replay: false, version: 2 });
    assert.deepEqual(await writeOperation(db, credential, publish), { replay: true, version: 2 });
    await assert.rejects(writeOperation(db, credential, { ...publish, reason: 'different reason binding' }), /idempotency_conflict/);
    passed('candidate publish and durable identity replay/reason conflict');
    const rollback = { kind: 'rollback' as const, requestId: 'candidate-rollback-1', expectedVersion: 2, reason: 'candidate synthetic rollback', targetId: original[0].id };
    await writeOperation(db, credential, rollback);
    const sameValueTarget = await db.platformConfigChange.findUnique({ where: { requestId: publish.requestId } });
    assert.equal(sameValueTarget.afterJson, original[0].afterJson);
    await assert.rejects(writeOperation(db, credential, { ...rollback, targetId: sameValueTarget.id }), /idempotency_conflict/);
    passed('candidate rollback binds different IDs with identical value');
    let busy: any;
    const replayQueryStart = queries.length;
    await writeOperation(db, credential, rollback, { afterFence: async () => { busy = await peer(); assert.equal(busy.code, 5); assert.equal(busy.name, 'SQLITE_BUSY'); } });
    assert(queries.slice(replayQueryStart).some(query => query === 'BEGIN IMMEDIATE'));
    console.log('LOCK_EVIDENCE', JSON.stringify(busy), 'QUERY', 'BEGIN IMMEDIATE');
    passed('Prisma BEGIN IMMEDIATE replay fences independent revoker with timeout=0');
    assert.equal((await peer()).result, 'revoked');
    await assert.rejects(writeOperation(db, credential, rollback), /forbidden/);
    passed('revocation committed first rejects replay');
    await old.adminSession.update({ where: { id: 'browser-session' }, data: { revokedAt: null } });
    await old.adminSession.update({ where: { id: 'browser-session' }, data: { expiresAt: new Date(Date.now() + 1000) } });
    const beforeExpiry = await db.platformConfig.findUnique({ where: { namespace_key: { namespace, key } } });
    let finalHookRan = false;
    await assert.rejects(writeOperation(db, credential, { ...publish, requestId: 'expire-candidate-1', expectedVersion: 3 }, { beforeFinalAuth: async () => {
      finalHookRan = true;
      await new Promise(resolve => setTimeout(resolve, 1100));
    } }), /forbidden/);
    assert.equal(finalHookRan, true);
    assert.deepEqual(await db.platformConfig.findUnique({ where: { namespace_key: { namespace, key } } }), beforeExpiry);
    assert.equal(await db.platformConfigChange.count({ where: { requestId: 'expire-candidate-1' } }), 0);
    passed('natural expiry before final auth rolls back config/history; no commit-time expiry guarantee');
    await old.adminSession.update({ where: { id: 'browser-session' }, data: { expiresAt: new Date(Date.now() + 3600000) } });
    const current = await db.platformConfig.findUnique({ where: { namespace_key: { namespace, key } } });
    for (const value of [{ enabled: true, secret: 'sk-' + 'x'.repeat(30) }, { enabled: 'yes' }, { enabled: true, extra: 'x'.repeat(17000) }]) await assert.rejects(writeOperation(db, credential, { ...publish, expectedVersion: current.version, requestId: 'invalid-value-test', value: value as any }), /invalid_operation/);
    await assert.rejects(writeOperation(db, credential, { ...publish, reason: ' '.repeat(501) }), /invalid_operation/);
    passed('candidate strict admission value/secret/size and raw reason bound');
    await db.$executeRawUnsafe('PRAGMA recursive_triggers=OFF');
    const base = await db.platformConfigChange.findUnique({ where: { requestId: publish.requestId } });
    const insert = 'INSERT OR REPLACE INTO PlatformConfigChange (id,namespace,key,requestId,version,beforeJson,afterJson,reason,adminUserId,operationKind,expectedVersion,requestPayloadHash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)';
    for (const collision of ['id','requestId','version']) {
      await assert.rejects(db.$executeRawUnsafe(insert, collision === 'id' ? base.id : 'unique-' + collision, namespace,key, collision === 'requestId' ? base.requestId : 'request-' + collision, collision === 'version' ? base.version : 100, 'null','{"enabled":true}','synthetic test reason','admin','publish',collision === 'version' ? base.version - 1 : 99,'a'.repeat(64)), /history_identity_conflict/);
    }
    await assert.rejects(db.$executeRawUnsafe(insert, 'nul-hash',namespace,key,'nul-hash-request',100,'null','{"enabled":true}','synthetic test reason','admin','publish',99,'a'.repeat(64)+'\0tail'));
    await assert.rejects(db.platformConfigChange.update({ where: { id: base.id }, data: { reason: 'rewrite forbidden' } }), (error: any) => error.code === 'P2003');
    await assert.rejects(db.$executeRawUnsafe('UPDATE PlatformConfigChange SET reason=? WHERE id=?', 'rewrite forbidden', base.id), /history_immutable/);
    await assert.rejects(db.$executeRawUnsafe('DELETE FROM PlatformConfigChange WHERE id=?', base.id), /history_immutable/);
    passed('REPLACE three keys with recursive_triggers OFF; NUL hash and immutability guards');
    assert.equal((await PUT(request({ ...body, expectedVersion: current.version, requestId: 'old-after-upgrade' }))).status, 409);
    passed('old API cannot write required new metadata after migration (deployment incompatibility)');
    for (const table of ['PlatformConfigChange', 'OpsAudit']) {
      const before = await db.platformConfig.findUnique({ where: { namespace_key: { namespace, key } } });
      const counts = [await db.platformConfigChange.count(), await db.opsAudit.count()];
      const failureQueries = queries.length;
      let failureTriggerInstalled = false;
      await assert.rejects(writeOperation(db, credential, { ...publish, expectedVersion: before.version, requestId: 'failure-' + table }, { afterFence: async (tx: any) => {
        await tx.$executeRawUnsafe(`CREATE TEMP TRIGGER test_insert_failure BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'synthetic_insert_failure'); END`);
        const installed = await tx.$queryRawUnsafe("SELECT sql FROM sqlite_temp_master WHERE name='test_insert_failure'");
        assert.equal(installed.length, 1);
        assert(installed[0].sql.includes(`BEFORE INSERT ON ${table}`));
        failureTriggerInstalled = true;
      } }), (error: any) => error.code === 'P2003');
      assert.equal(failureTriggerInstalled, true);
      assert(queries.slice(failureQueries).some(query => query.startsWith('INSERT INTO') && query.includes(table)), 'must reach real failing INSERT');
      assert.deepEqual(await db.platformConfig.findUnique({ where: { namespace_key: { namespace, key } } }), before);
      assert.deepEqual([await db.platformConfigChange.count(), await db.opsAudit.count()], counts);
    }
    passed('real history/audit INSERT errors roll back config/history/audit');
    const raceVersion = (await db.platformConfig.findUnique({ where: { namespace_key: { namespace, key } } })).version;
    const race = await Promise.allSettled([writeOperation(db, credential, { ...publish, expectedVersion: raceVersion, requestId: 'publish-cas-race-a' }), writeOperation(contender, credential, { ...publish, expectedVersion: raceVersion, requestId: 'publish-cas-race-b' })]);
    assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
    const duplicate = { ...publish, expectedVersion: raceVersion + 1, requestId: 'duplicate-request-race' };
    const duplicateResults = await Promise.all([writeOperation(db, credential, duplicate), writeOperation(contender, credential, duplicate)]);
    assert.deepEqual(duplicateResults.map(result => result.replay).sort(), [false, true]);
    passed('two Prisma clients CAS and duplicate request races');
    await old.opsSession.create({ data: { id: 'cli-session', adminUserId: 'admin', tokenHash: auth.hashSessionToken('synthetic-cli'), expiresAt: new Date(Date.now() + 3600000) } });
    const dual = new Request('http://test.local', { headers: { ...headers, 'x-ops-cli-token': 'synthetic-cli' } });
    const cliCredential = await selectCredential(dual);
    assert.equal(cliCredential.kind, 'cli');
    await old.opsSession.update({ where: { id: 'cli-session' }, data: { revokedAt: new Date() } });
    await assert.rejects(writeOperation(db, cliCredential, duplicate), /forbidden/);
    passed('selected CLI revoked cannot fall back to valid browser');
    await db.$executeRawUnsafe('DROP TRIGGER PlatformConfigChange_no_replace');
    await assert.rejects(writeOperation(db, credential, duplicate), /schema_not_ready/);
    passed('candidate schema readiness rejects missing guard even for replay');
    console.log('T35_ALL_CHECKS_PASSED', checks.length);
  } finally { await Promise.all([old.$disconnect(), db.$disconnect(), contender.$disconnect()]); }
}
