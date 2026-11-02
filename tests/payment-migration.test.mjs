import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { migratePaymentOrders, assertPaymentMigrationReady } from '../scripts/payment-migration.mjs';

const base = `CREATE TABLE PaymentOrder (id TEXT NOT NULL PRIMARY KEY, userId TEXT NOT NULL, channel TEXT NOT NULL,
 instrument TEXT NOT NULL DEFAULT 'checkout', amountFen INTEGER NOT NULL, providerOrderId TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending')`;
function fixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'payment-migration-test-'));
  const db = new DatabaseSync(join(dir, 'fixture.sqlite'));
  try { db.exec(base); fn(db); } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
}
const old = `INSERT INTO PaymentOrder(id,userId,channel,amountFen) VALUES('old','u','wechat',100)`;
const insert = `INSERT INTO PaymentOrder(id,userId,channel,amountFen,currency,quoteVersion,paymentMode,merchantAppId,merchantId,walletAuthority) VALUES(?,?,?,?,?,?,?,?,?,?)`;
const row = (id) => [id,'u','wechat',100,'CNY','CNY_TOPUP_V1','live','app','merchant','local'];

test('old, partial and db-push style databases migrate twice without inventing history', () => {
  for (const mode of ['old', 'partial', 'push']) fixture((db) => {
    db.exec(old);
    const names = ['currency','quoteVersion','paymentMode','merchantAppId','merchantId','walletAuthority','providerTxnKey'];
    for (const name of mode === 'old' ? [] : mode === 'partial' ? names.slice(0,3) : names) db.exec(`ALTER TABLE PaymentOrder ADD COLUMN "${name}" TEXT`);
    if (mode === 'push') db.exec('CREATE UNIQUE INDEX PaymentOrder_providerTxnKey_key ON PaymentOrder(providerTxnKey)');
    migratePaymentOrders(db); migratePaymentOrders(db); assertPaymentMigrationReady(db);
    const result = db.prepare('SELECT currency, walletAuthority, providerTxnKey FROM PaymentOrder WHERE id = ?').get('old');
    assert.deepEqual({...result}, {currency:null,walletAuthority:null,providerTxnKey:null});
  });
});
test('new snapshots and bound transaction key are immutable; replace cannot bypass', () => fixture((db) => {
  db.exec(old); db.exec("UPDATE PaymentOrder SET providerOrderId='historical' WHERE id='old'"); migratePaymentOrders(db);
  assert.throws(() => db.exec("UPDATE PaymentOrder SET providerOrderId='changed' WHERE id='old'"));
  assert.throws(() => db.exec("INSERT INTO PaymentOrder(id,userId,channel,amountFen) VALUES('bad','u','wechat',1)"));
  db.prepare(insert).run(...row('a')); db.prepare(insert).run(...row('b'));
  for (const amount of [-1, 99, 100.5, 5000001]) { const values=row('invalid'); values[3]=amount; assert.throws(() => db.prepare(insert).run(...values)); }
  assert.throws(() => db.exec("UPDATE PaymentOrder SET providerOrderId=x'4142' WHERE id='b'"));
  db.exec("UPDATE PaymentOrder SET providerOrderId='sandbox_order' WHERE id='b'");
  assert.throws(() => db.exec("UPDATE PaymentOrder SET providerOrderId='other' WHERE id='b'"));
  assert.throws(() => db.exec("UPDATE PaymentOrder SET providerOrderId='' WHERE id='b'"));
  assert.throws(() => db.prepare(insert).run('blob','u','wechat',100,'CNY','CNY_TOPUP_V1','live',Buffer.from('app'),'merchant','local'));
  assert.throws(() => db.exec("UPDATE PaymentOrder SET providerTxnKey=x'4142' WHERE id='b'"));
  db.prepare(insert).run('sandbox','u','wechat',100,'CNY','CNY_TOPUP_V1','sandbox',null,null,'control');
  db.exec("UPDATE PaymentOrder SET providerOrderId='sandbox_bound' WHERE id='sandbox'");
  assert.throws(() => db.exec("UPDATE PaymentOrder SET providerOrderId='sandbox_changed' WHERE id='sandbox'"));
  for (const values of [['x','u','wechat',100,'USD','CNY_TOPUP_V1','live','app','merchant','local'], ['x','u','wechat',100,'CNY','v1','live','app','merchant','local'], ['x','u','wechat',100,'CNY','CNY_TOPUP_V1','live',null,null,'local'], ['x','u','wechat',100,'CNY','CNY_TOPUP_V1','sandbox',null,null,'other']]) assert.throws(() => db.prepare(insert).run(...values));
  db.exec("UPDATE PaymentOrder SET providerTxnKey = 'txn1', status = 'paid' WHERE id = 'a'");
  for (const sql of ["UPDATE PaymentOrder SET amountFen=200 WHERE id='a'", "UPDATE PaymentOrder SET walletAuthority='control' WHERE id='a'", "UPDATE PaymentOrder SET providerTxnKey='txn2' WHERE id='a'", "UPDATE PaymentOrder SET providerTxnKey=NULL WHERE id='a'", "UPDATE PaymentOrder SET currency='CNY' WHERE id='old'", "UPDATE PaymentOrder SET providerTxnKey='legacy-txn' WHERE id='old'", "DELETE FROM PaymentOrder WHERE id='a'", "UPDATE PaymentOrder SET providerTxnKey='txn1' WHERE id='b'"]) assert.throws(() => db.exec(sql), sql);
  db.exec('PRAGMA recursive_triggers=OFF');
  assert.throws(() => db.exec("UPDATE OR REPLACE PaymentOrder SET providerTxnKey='txn1' WHERE id='b'"));
  assert.equal(db.prepare("SELECT count(*) n FROM PaymentOrder WHERE id IN ('a','b')").get().n, 2);
  assert.equal(db.prepare("SELECT providerTxnKey FROM PaymentOrder WHERE id='b'").get().providerTxnKey, null);
  assert.throws(() => db.prepare(insert.replace('INSERT INTO', 'INSERT OR REPLACE INTO')).run(...row('a')));
  assert.throws(() => db.exec("INSERT OR REPLACE INTO PaymentOrder(id,userId,channel,amountFen,currency,quoteVersion,paymentMode,merchantAppId,merchantId,walletAuthority,providerTxnKey) VALUES('c','u','wechat',100,'CNY','CNY_TOPUP_V1','live','app','merchant','local','txn1')"));
  assert.equal(db.prepare('SELECT count(*) n FROM PaymentOrder').get().n, 4);
}));
test('incompatible or duplicate data rolls back all added columns and definitions', () => {
  fixture((db) => { db.exec('ALTER TABLE PaymentOrder ADD COLUMN currency INTEGER'); assert.throws(() => migratePaymentOrders(db)); assert.equal(db.prepare('PRAGMA table_info(PaymentOrder)').all().some((x) => x.name === 'walletAuthority'), false); });
  fixture((db) => { db.exec('ALTER TABLE PaymentOrder ADD COLUMN providerTxnKey TEXT'); db.exec(old); db.exec("INSERT INTO PaymentOrder(id,userId,channel,amountFen,providerTxnKey) VALUES('b','u','wechat',1,'dup')"); db.exec("UPDATE PaymentOrder SET providerTxnKey='dup' WHERE id='old'"); assert.throws(() => migratePaymentOrders(db)); assert.equal(db.prepare('PRAGMA table_info(PaymentOrder)').all().some((x) => x.name === 'currency'), false); });
  fixture((db) => { db.exec('CREATE UNIQUE INDEX unexpected_unique ON PaymentOrder(userId)'); assert.throws(() => migratePaymentOrders(db)); assert.equal(db.prepare('PRAGMA table_info(PaymentOrder)').all().some((x) => x.name === 'currency'), false); });
  fixture((db) => { db.exec('ALTER TABLE PaymentOrder ADD COLUMN providerTxnKey TEXT'); db.exec('CREATE UNIQUE INDEX nocase_key ON PaymentOrder(providerTxnKey COLLATE NOCASE)'); assert.throws(() => migratePaymentOrders(db)); assert.equal(db.prepare('PRAGMA table_info(PaymentOrder)').all().some((x) => x.name === 'currency'), false); });
});
test('readiness detects missing and modified protections', () => fixture((db) => {
  migratePaymentOrders(db); db.exec('DROP TRIGGER payment_snapshot_update'); assert.throws(() => assertPaymentMigrationReady(db));
  db.exec('CREATE TRIGGER payment_snapshot_update BEFORE UPDATE ON PaymentOrder BEGIN SELECT 1; END');
  assert.throws(() => assertPaymentMigrationReady(db)); assert.throws(() => migratePaymentOrders(db));
}));
test('NOCASE text columns fail closed before migration writes', () => fixture((db) => {
  db.exec('DROP TABLE PaymentOrder');
  db.exec(`CREATE TABLE PaymentOrder (id TEXT NOT NULL PRIMARY KEY, userId TEXT COLLATE NOCASE NOT NULL,
    channel TEXT COLLATE NOCASE NOT NULL, instrument TEXT COLLATE NOCASE NOT NULL DEFAULT 'checkout', amountFen INTEGER NOT NULL, providerOrderId TEXT NOT NULL DEFAULT '',
    currency TEXT COLLATE NOCASE, quoteVersion TEXT COLLATE NOCASE, paymentMode TEXT COLLATE NOCASE,
    merchantAppId TEXT COLLATE NOCASE, merchantId TEXT COLLATE NOCASE, walletAuthority TEXT COLLATE NOCASE,
    providerTxnKey TEXT COLLATE NOCASE)`);
  assert.throws(() => migratePaymentOrders(db), /unsupported_payment_table_ddl/);
  assert.throws(() => assertPaymentMigrationReady(db), /unsupported_payment_table_ddl/);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='trigger' AND tbl_name='PaymentOrder'").get().n, 0);
}));
test('NOCASE id with BINARY primary key and case-distinct historical rows fails atomically', () => fixture((db) => {
  db.exec('DROP TABLE PaymentOrder');
  db.exec(`CREATE TABLE PaymentOrder (id TEXT COLLATE NOCASE NOT NULL, userId TEXT NOT NULL,
    channel TEXT NOT NULL, instrument TEXT NOT NULL DEFAULT 'checkout', amountFen INTEGER NOT NULL, providerOrderId TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(id COLLATE BINARY))`);
  db.exec("INSERT INTO PaymentOrder(id,userId,channel,amountFen) VALUES('A','u','wechat',100),('a','u','wechat',100)");
  assert.throws(() => migratePaymentOrders(db), /unsupported_payment_table_ddl/);
  assert.throws(() => assertPaymentMigrationReady(db), /unsupported_payment_table_ddl/);
  assert.equal(db.prepare('SELECT count(*) n FROM PaymentOrder').get().n, 2);
  assert.equal(db.prepare('PRAGMA table_info(PaymentOrder)').all().some((x) => x.name === 'currency'), false);
}));
test('missing table DDL and explicit BINARY collation both fail closed', () => fixture((db) => {
  db.exec('DROP TABLE PaymentOrder');
  assert.throws(() => migratePaymentOrders(db), /unsupported_payment_table_ddl/);
  assert.throws(() => assertPaymentMigrationReady(db), /unsupported_payment_table_ddl/);
  db.exec(`CREATE TABLE PaymentOrder (id TEXT COLLATE BINARY NOT NULL PRIMARY KEY, userId TEXT NOT NULL, channel TEXT NOT NULL, instrument TEXT NOT NULL, amountFen INTEGER NOT NULL)`);
  assert.throws(() => migratePaymentOrders(db), /unsupported_payment_table_ddl/);
  assert.equal(db.prepare('PRAGMA table_info(PaymentOrder)').all().some((x) => x.name === 'currency'), false);
}));
test('CLI requires explicit absolute existing file and supports apply and read-only check', () => fixture((db) => {
  const path = db.prepare('PRAGMA database_list').all()[0].file;
  const cli = (args) => spawnSync(process.execPath, [join(import.meta.dirname, '../scripts/payment-migration-cli.mjs'), ...args], { encoding: 'utf8' });
  assert.equal(cli([]).status, 2);
  assert.equal(cli(['--apply']).status, 2);
  assert.equal(cli(['--check', 'relative.sqlite']).status, 2);
  assert.equal(cli(['--apply', join(import.meta.dirname, 'absent.sqlite')]).status, 1);
  assert.equal(cli(['--check', path]).status, 1);
  const applied = cli(['--apply', path]); assert.equal(applied.status, 0, applied.stderr);
  const checked = cli(['--check', path]); assert.equal(checked.status, 0, checked.stderr);
  assert.equal(cli(['--apply', path]).status, 0);
}));
