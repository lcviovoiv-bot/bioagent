import legacyV2 from './payment-v2-legacy-ddl.json' with { type: 'json' };
// Offline migration: deployment must gate new writes and supply complete snapshots.
import { paymentTriggerDDL as previousTriggerDDL } from './payment-v1-migration.mjs';
import { readFileSync } from 'node:fs';
// Exact v2 definitions previously shipped by this branch. Never accept an
// arbitrary trigger as an upgrade source.
const previousV2TriggerDDL = JSON.parse(readFileSync(new URL('../src/lib/payments/migration-v2-previous-ddl.json', import.meta.url), 'utf8')).triggers;
const fields = ['currency', 'quoteVersion', 'paymentMode', 'merchantAppId', 'merchantId', 'walletAuthority', 'providerTxnKey', 'controlProtocolVersion', 'controlLedgerInstanceId', 'controlRecipientUserId', 'controlRecipientSubject', 'controlWriterEpoch', 'controlReceiptCreatedAt'];
const quote = (s) => `"${s.replaceAll('"', '""')}"`;
export const paymentTriggerDDL = Object.freeze({
  payment_snapshot_insert: `CREATE TRIGGER payment_snapshot_insert BEFORE INSERT ON PaymentOrder BEGIN
    SELECT CASE WHEN typeof(NEW.id) <> 'text' OR typeof(NEW.userId) <> 'text' OR typeof(NEW.channel) <> 'text' OR typeof(NEW.instrument) <> 'text'
      OR typeof(NEW.providerOrderId) <> 'text' OR typeof(NEW.amountFen) <> 'integer' OR NEW.amountFen < 100 OR NEW.amountFen > 5000000
      OR typeof(NEW.currency) <> 'text' OR typeof(NEW.quoteVersion) <> 'text' OR typeof(NEW.paymentMode) <> 'text' OR typeof(NEW.walletAuthority) <> 'text'
      OR (NEW.merchantAppId IS NOT NULL AND typeof(NEW.merchantAppId) <> 'text') OR (NEW.merchantId IS NOT NULL AND typeof(NEW.merchantId) <> 'text')
      OR NEW.currency COLLATE BINARY IS NOT 'CNY' OR NEW.quoteVersion COLLATE BINARY IS NOT 'CNY_TOPUP_V1'
      OR NEW.paymentMode IS NULL OR NEW.paymentMode COLLATE BINARY NOT IN ('sandbox','live')
      OR (NEW.paymentMode COLLATE BINARY = 'live' AND (NEW.merchantAppId IS NULL OR NEW.merchantAppId = '' OR NEW.merchantId IS NULL OR NEW.merchantId = ''))
      OR NEW.walletAuthority IS NULL OR NEW.walletAuthority COLLATE BINARY NOT IN ('local','control')
      OR (NEW.walletAuthority COLLATE BINARY = 'local' AND (NEW.controlProtocolVersion IS NOT NULL OR NEW.controlLedgerInstanceId IS NOT NULL OR NEW.controlRecipientUserId IS NOT NULL OR NEW.controlRecipientSubject IS NOT NULL))
      OR NEW.controlWriterEpoch IS NOT NULL OR NEW.controlReceiptCreatedAt IS NOT NULL
      OR (NEW.walletAuthority COLLATE BINARY = 'control' AND (NEW.paymentMode COLLATE BINARY IS NOT 'live' OR NEW.status COLLATE BINARY IS NOT 'pending' OR NEW.controlCreditStatus COLLATE BINARY IS NOT 'none' OR NEW.controlLedgerId COLLATE BINARY IS NOT '' OR NEW.controlCreditKey COLLATE BINARY IS NOT ''
        OR typeof(NEW.controlProtocolVersion) <> 'integer' OR NEW.controlProtocolVersion <> 2
        OR typeof(NEW.controlLedgerInstanceId) <> 'text' OR instr(NEW.controlLedgerInstanceId,char(0)) <> 0 OR length(NEW.controlLedgerInstanceId) NOT BETWEEN 1 AND 200 OR NEW.controlLedgerInstanceId GLOB '*[^A-Za-z0-9._-]*'
        OR typeof(NEW.controlRecipientUserId) <> 'text' OR instr(NEW.controlRecipientUserId,char(0)) <> 0 OR length(NEW.controlRecipientUserId) NOT BETWEEN 1 AND 200 OR NEW.controlRecipientUserId GLOB '*[^A-Za-z0-9._-]*'
        OR typeof(NEW.controlRecipientSubject) <> 'text' OR NEW.controlRecipientSubject COLLATE BINARY IS NOT ('control:' || NEW.controlLedgerInstanceId || ':' || NEW.controlRecipientUserId) COLLATE BINARY))
      OR NEW.providerTxnKey IS NOT NULL OR NEW.status COLLATE BINARY = 'closed' THEN RAISE(ABORT, 'payment_snapshot_required') END;
    SELECT CASE WHEN EXISTS (SELECT 1 FROM PaymentOrder WHERE id COLLATE BINARY = NEW.id COLLATE BINARY)
      OR (NEW.providerTxnKey IS NOT NULL AND EXISTS (SELECT 1 FROM PaymentOrder WHERE providerTxnKey COLLATE BINARY = NEW.providerTxnKey COLLATE BINARY))
      THEN RAISE(ABORT, 'payment_identity_conflict') END;
  END`,
  payment_snapshot_update: `CREATE TRIGGER payment_snapshot_update BEFORE UPDATE ON PaymentOrder BEGIN
    SELECT CASE WHEN NEW.id COLLATE BINARY IS NOT OLD.id COLLATE BINARY OR NEW.userId COLLATE BINARY IS NOT OLD.userId COLLATE BINARY OR NEW.channel COLLATE BINARY IS NOT OLD.channel COLLATE BINARY
      OR (OLD.status COLLATE BINARY = 'paid' AND NEW.status COLLATE BINARY IS NOT 'paid')
      OR NEW.instrument COLLATE BINARY IS NOT OLD.instrument COLLATE BINARY OR NEW.amountFen IS NOT OLD.amountFen OR NEW.currency COLLATE BINARY IS NOT OLD.currency COLLATE BINARY
      OR NEW.quoteVersion COLLATE BINARY IS NOT OLD.quoteVersion COLLATE BINARY OR NEW.paymentMode COLLATE BINARY IS NOT OLD.paymentMode COLLATE BINARY
      OR NEW.merchantAppId COLLATE BINARY IS NOT OLD.merchantAppId COLLATE BINARY OR NEW.merchantId COLLATE BINARY IS NOT OLD.merchantId COLLATE BINARY OR NEW.walletAuthority COLLATE BINARY IS NOT OLD.walletAuthority COLLATE BINARY
      OR NEW.controlProtocolVersion IS NOT OLD.controlProtocolVersion OR NEW.controlLedgerInstanceId COLLATE BINARY IS NOT OLD.controlLedgerInstanceId COLLATE BINARY
      OR NEW.controlRecipientUserId COLLATE BINARY IS NOT OLD.controlRecipientUserId COLLATE BINARY OR NEW.controlRecipientSubject COLLATE BINARY IS NOT OLD.controlRecipientSubject COLLATE BINARY
      OR (OLD.controlWriterEpoch IS NOT NULL AND NEW.controlWriterEpoch COLLATE BINARY IS NOT OLD.controlWriterEpoch COLLATE BINARY)
      OR (OLD.controlReceiptCreatedAt IS NOT NULL AND NEW.controlReceiptCreatedAt COLLATE BINARY IS NOT OLD.controlReceiptCreatedAt COLLATE BINARY)
      OR (OLD.controlWriterEpoch IS NOT NULL AND (NEW.controlLedgerId COLLATE BINARY IS NOT OLD.controlLedgerId COLLATE BINARY OR NEW.controlCreditKey COLLATE BINARY IS NOT OLD.controlCreditKey COLLATE BINARY OR NEW.status COLLATE BINARY IS NOT 'paid' OR NEW.controlCreditStatus COLLATE BINARY IS NOT 'credited'))
      OR ((NEW.controlWriterEpoch IS NULL) <> (NEW.controlReceiptCreatedAt IS NULL))
      OR (NEW.controlWriterEpoch IS NOT NULL AND (typeof(NEW.controlWriterEpoch) <> 'text' OR NEW.controlWriterEpoch = '' OR typeof(NEW.controlReceiptCreatedAt) <> 'text' OR NEW.controlReceiptCreatedAt = ''))
      OR (OLD.controlWriterEpoch IS NULL AND NEW.controlWriterEpoch IS NOT NULL AND (OLD.walletAuthority COLLATE BINARY IS NOT 'control' OR OLD.controlProtocolVersion IS NOT 2 OR NEW.status COLLATE BINARY IS NOT 'paid' OR NEW.controlCreditStatus COLLATE BINARY IS NOT 'credited' OR typeof(NEW.controlLedgerId) <> 'text' OR NEW.controlLedgerId = ''
        OR typeof(OLD.providerTxnKey) <> 'text' OR OLD.providerTxnKey = '' OR typeof(OLD.providerOrderId) <> 'text' OR OLD.providerOrderId = '' OR typeof(OLD.controlCreditKey) <> 'text' OR OLD.controlCreditKey COLLATE BINARY IS NOT ('payment:' || OLD.id) COLLATE BINARY
        OR NEW.controlCreditKey COLLATE BINARY IS NOT OLD.controlCreditKey COLLATE BINARY))
      OR (OLD.walletAuthority COLLATE BINARY = 'control' AND OLD.controlProtocolVersion = 2 AND (NEW.status COLLATE BINARY = 'paid' OR NEW.controlCreditStatus COLLATE BINARY = 'credited') AND (NEW.controlWriterEpoch IS NULL OR NEW.controlReceiptCreatedAt IS NULL))
      OR (OLD.walletAuthority COLLATE BINARY = 'control' AND OLD.controlProtocolVersion IS NULL AND
        ((NEW.status COLLATE BINARY = 'paid' AND OLD.status COLLATE BINARY IS NOT 'paid') OR (NEW.controlCreditStatus COLLATE BINARY = 'credited' AND OLD.controlCreditStatus COLLATE BINARY IS NOT 'credited') OR NEW.providerTxnKey COLLATE BINARY IS NOT OLD.providerTxnKey COLLATE BINARY))
      OR (OLD.status COLLATE BINARY = 'closed' AND (NEW.status COLLATE BINARY IS NOT 'closed' OR NEW.providerOrderId COLLATE BINARY IS NOT OLD.providerOrderId COLLATE BINARY OR NEW.providerTxnKey COLLATE BINARY IS NOT OLD.providerTxnKey COLLATE BINARY OR NEW.controlCreditStatus COLLATE BINARY IS NOT OLD.controlCreditStatus COLLATE BINARY OR NEW.controlLedgerId COLLATE BINARY IS NOT OLD.controlLedgerId COLLATE BINARY OR NEW.controlCreditKey COLLATE BINARY IS NOT OLD.controlCreditKey COLLATE BINARY OR NEW.controlWriterEpoch IS NOT OLD.controlWriterEpoch OR NEW.controlReceiptCreatedAt IS NOT OLD.controlReceiptCreatedAt))
      OR (NEW.status COLLATE BINARY = 'closed' AND OLD.status COLLATE BINARY IS NOT 'closed' AND (OLD.status COLLATE BINARY IS NOT 'pending' OR OLD.providerOrderId IS NOT '' OR NEW.providerOrderId IS NOT '' OR OLD.providerTxnKey IS NOT NULL OR NEW.providerTxnKey IS NOT NULL OR OLD.controlCreditStatus IS NOT 'none' OR NEW.controlCreditStatus IS NOT 'none' OR OLD.controlLedgerId IS NOT '' OR NEW.controlLedgerId IS NOT '' OR OLD.controlCreditKey IS NOT '' OR NEW.controlCreditKey IS NOT '' OR OLD.controlWriterEpoch IS NOT NULL OR NEW.controlWriterEpoch IS NOT NULL OR OLD.controlReceiptCreatedAt IS NOT NULL OR NEW.controlReceiptCreatedAt IS NOT NULL))
      OR typeof(NEW.providerOrderId) <> 'text' OR (OLD.providerOrderId COLLATE BINARY <> '' AND NEW.providerOrderId COLLATE BINARY IS NOT OLD.providerOrderId COLLATE BINARY)
      OR (OLD.walletAuthority IS NULL AND NEW.providerTxnKey COLLATE BINARY IS NOT OLD.providerTxnKey COLLATE BINARY)
      OR (OLD.providerTxnKey IS NOT NULL AND NEW.providerTxnKey COLLATE BINARY IS NOT OLD.providerTxnKey COLLATE BINARY)
      OR (NEW.providerTxnKey IS NOT NULL AND (typeof(NEW.providerTxnKey) <> 'text' OR NEW.providerTxnKey = '')) THEN RAISE(ABORT, 'payment_snapshot_immutable') END;
    SELECT CASE WHEN NEW.providerTxnKey IS NOT NULL AND EXISTS
      (SELECT 1 FROM PaymentOrder WHERE providerTxnKey COLLATE BINARY = NEW.providerTxnKey COLLATE BINARY AND id COLLATE BINARY IS NOT OLD.id COLLATE BINARY)
      THEN RAISE(ABORT, 'payment_transaction_key_conflict') END;
  END`,
  payment_snapshot_delete: `CREATE TRIGGER payment_snapshot_delete BEFORE DELETE ON PaymentOrder BEGIN
    SELECT RAISE(ABORT, 'payment_snapshot_delete_forbidden');
  END`,
});
export const paymentIndexDDL = 'CREATE UNIQUE INDEX payment_provider_txn_key_unique ON PaymentOrder(providerTxnKey COLLATE BINARY)';
const normalize = (s) => s.trim().replace(/;$/, '');
function columns(db) { return db.prepare('PRAGMA table_info("PaymentOrder")').all(); }
function assertColumns(db, allowMissing) {
  // Prisma's ordinary equality follows column collation; reject even explicit
  // BINARY rather than trying to infer the meaning of arbitrary table DDL.
  const tableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='PaymentOrder'").get()?.sql;
  if (typeof tableSql !== 'string' || /\bcollate\b/i.test(tableSql)) throw Error('unsupported_payment_table_ddl');
  const rows = columns(db), byName = new Map(rows.map((r) => [r.name, r]));
  for (const name of ['id', 'userId', 'channel', 'instrument', 'providerOrderId', 'status', 'controlCreditStatus', 'controlLedgerId', 'controlCreditKey', 'amountFen']) {
    const c = byName.get(name);
    if (!c || c.type.toUpperCase() !== (name === 'amountFen' ? 'INTEGER' : 'TEXT') || !c.notnull || (name === 'id' && c.pk !== 1)) throw Error('incompatible_payment_table');
  }
  if (rows.filter((c) => c.pk).length !== 1) throw Error('incompatible_primary_key');
  for (const name of fields) {
    const c = byName.get(name);
    if (!c && allowMissing) continue;
    if (!c || c.type.toUpperCase() !== (name === 'controlProtocolVersion' ? 'INTEGER' : 'TEXT') || c.notnull || c.dflt_value !== null || c.pk) throw Error('incompatible_snapshot_column');
  }
}
function assertUniqueIndexes(db) {
  for (const idx of db.prepare('PRAGMA index_list("PaymentOrder")').all()) {
    if (!idx.unique) continue;
    const cols = db.prepare(`PRAGMA index_info(${quote(idx.name)})`).all().map((r) => r.name);
    if (idx.partial || cols.length !== 1 || !['id', 'providerTxnKey'].includes(cols[0])) throw Error('unsupported_unique_index');
    const keys = db.prepare(`PRAGMA index_xinfo(${quote(idx.name)})`).all().filter((r) => r.key);
    if (keys.length !== 1 || keys[0].coll !== 'BINARY') throw Error('unsupported_unique_collation');
  }
}
function definition(db, type, name) {
  return db.prepare('SELECT sql FROM sqlite_master WHERE type = ? AND name = ? AND tbl_name = ?').get(type, name, 'PaymentOrder')?.sql;
}
export function assertPaymentMigrationReady(db) {
  assertColumns(db, false); assertUniqueIndexes(db);
  if (db.prepare("SELECT 1 FROM PaymentOrder WHERE providerTxnKey = '' OR (providerTxnKey IS NOT NULL AND typeof(providerTxnKey) <> 'text') LIMIT 1").get()) throw Error('invalid_existing_transaction_key');
  if (normalize(definition(db, 'index', 'payment_provider_txn_key_unique') ?? '') !== normalize(paymentIndexDDL)) throw Error('payment_index_not_ready');
  for (const [name, sql] of Object.entries(paymentTriggerDDL)) if (normalize(definition(db, 'trigger', name) ?? '') !== normalize(sql)) throw Error('payment_trigger_not_ready');
}
export function migratePaymentOrdersInTransaction(db) {
    assertColumns(db, true); assertUniqueIndexes(db);
    const installed = Object.keys(paymentTriggerDDL).map((name) => definition(db, 'trigger', name));
    const allAbsent = installed.every((sql) => !sql);
    const allPrevious = installed.every((sql, i) => sql && normalize(sql) === normalize(Object.values(previousTriggerDDL)[i]));
    const allPreviousV2 = installed.every((sql, i) => sql && normalize(sql) === normalize(Object.values(previousV2TriggerDDL)[i]));
    const allLegacyV2 = installed.every((sql, i) => sql && normalize(sql) === normalize(Object.values(legacyV2.triggers)[i]));
    const allCurrent = installed.every((sql, i) => sql && normalize(sql) === normalize(Object.values(paymentTriggerDDL)[i]));
    if (!allAbsent && !allPrevious && !allPreviousV2 && !allLegacyV2 && !allCurrent) throw Error('incompatible_named_trigger');
    const present = new Set(columns(db).map((c) => c.name));
    for (const field of fields) if (!present.has(field)) db.exec(`ALTER TABLE PaymentOrder ADD COLUMN ${quote(field)} ${field === 'controlProtocolVersion' ? 'INTEGER' : 'TEXT'}`);
    if (!allCurrent && !allPreviousV2 && !allLegacyV2 && db.prepare('SELECT 1 FROM PaymentOrder WHERE controlProtocolVersion IS NOT NULL OR controlLedgerInstanceId IS NOT NULL OR controlRecipientUserId IS NOT NULL OR controlRecipientSubject IS NOT NULL OR controlWriterEpoch IS NOT NULL OR controlReceiptCreatedAt IS NOT NULL LIMIT 1').get()) throw Error('untrusted_existing_v2_snapshot');
    if (db.prepare("SELECT 1 FROM PaymentOrder WHERE providerTxnKey = '' OR (providerTxnKey IS NOT NULL AND typeof(providerTxnKey) <> 'text') LIMIT 1").get()) throw Error('invalid_existing_transaction_key');
    const existingIndex = definition(db, 'index', 'payment_provider_txn_key_unique');
    if (existingIndex && normalize(existingIndex) !== normalize(paymentIndexDDL)) throw Error('incompatible_named_index');
    if (!existingIndex) db.exec(paymentIndexDDL);
    if (allPrevious || allPreviousV2) for (const name of Object.keys(paymentTriggerDDL)) db.exec(`DROP TRIGGER ${quote(name)}`);
    for (const [name, sql] of Object.entries(paymentTriggerDDL)) {
      const existing = definition(db, 'trigger', name);
      if (existing && normalize(existing) !== normalize(sql)) throw Error('incompatible_named_trigger');
      if (!existing) db.exec(sql);
    }
    assertPaymentMigrationReady(db);
}
export function migratePaymentOrders(db) {
  db.exec('BEGIN IMMEDIATE');
  try { migratePaymentOrdersInTransaction(db); db.exec('COMMIT'); }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
