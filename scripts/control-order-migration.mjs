import legacyDDL from './control-order-legacy-ddl.json' with { type: 'json' };
import { migratePaymentOrdersInTransaction, assertPaymentMigrationReady } from './payment-migration.mjs';

const objects = {
  ControlPaymentOrder: `CREATE TABLE ControlPaymentOrder (
    id TEXT NOT NULL PRIMARY KEY, protocolVersion INTEGER NOT NULL, ledgerInstanceId TEXT NOT NULL,
    recipientUserId TEXT NOT NULL, recipientSubject TEXT NOT NULL, channel TEXT NOT NULL, instrument TEXT NOT NULL,
    amountFen INTEGER NOT NULL, currency TEXT NOT NULL, quoteVersion TEXT NOT NULL, paymentMode TEXT NOT NULL,
    merchantAppId TEXT NOT NULL, merchantId TEXT NOT NULL, providerOrderId TEXT NOT NULL DEFAULT '',
    providerTxnKey TEXT, status TEXT NOT NULL DEFAULT 'pending', controlCreditKey TEXT NOT NULL DEFAULT '',
    controlLedgerId TEXT NOT NULL DEFAULT '', controlWriterEpoch TEXT, controlReceiptCreatedAt TEXT,
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  )`,
  PaymentProviderClaim: `CREATE TABLE PaymentProviderClaim (providerTxnKey TEXT NOT NULL PRIMARY KEY, paymentKey TEXT NOT NULL UNIQUE, ownerKind TEXT NOT NULL, ownerOrderId TEXT NOT NULL, UNIQUE(ownerKind,ownerOrderId))`,
};
const triggers = {
  claim_local_insert_guard: `CREATE TRIGGER claim_local_insert_guard BEFORE INSERT ON PaymentOrder BEGIN
    SELECT CASE WHEN NEW.id GLOB 'cpo_*' OR EXISTS(SELECT 1 FROM ControlPaymentOrder WHERE id COLLATE BINARY=NEW.id COLLATE BINARY) THEN RAISE(ABORT,'payment_id_reserved') END;
  END`,
  claim_local_close_guard: `CREATE TRIGGER claim_local_close_guard BEFORE UPDATE ON PaymentOrder WHEN NEW.status COLLATE BINARY='closed' AND OLD.status COLLATE BINARY IS NOT 'closed' BEGIN
    SELECT CASE WHEN EXISTS(SELECT 1 FROM PaymentProviderClaim WHERE (ownerKind='local-order' AND ownerOrderId COLLATE BINARY=OLD.id COLLATE BINARY) OR paymentKey COLLATE BINARY=('payment:'||OLD.id) COLLATE BINARY) THEN RAISE(ABORT,'payment_close_claimed') END;
  END`,
  claim_local_update_guard: `CREATE TRIGGER claim_local_update_guard BEFORE UPDATE ON PaymentOrder WHEN NEW.providerTxnKey IS NOT OLD.providerTxnKey AND NEW.providerTxnKey IS NOT NULL BEGIN
    SELECT CASE WHEN typeof(NEW.providerTxnKey)<>'text' OR NEW.channel NOT IN ('wechat','wecom','alipay','unionpay')
      OR typeof(NEW.merchantId)<>'text' OR NEW.merchantId='' OR typeof(NEW.providerOrderId)<>'text' OR NEW.providerOrderId=''
      OR NEW.providerTxnKey COLLATE BINARY IS NOT json_array(CASE WHEN NEW.channel='wecom' THEN 'wechat' ELSE NEW.channel END,NEW.merchantId,NEW.providerOrderId) COLLATE BINARY
      THEN RAISE(ABORT,'invalid_local_provider_key') END;
    SELECT CASE WHEN EXISTS(SELECT 1 FROM PaymentProviderClaim WHERE providerTxnKey COLLATE BINARY=NEW.providerTxnKey COLLATE BINARY) THEN RAISE(ABORT,'payment_global_claim_conflict') END;
  END`,
  claim_local_after_update: `CREATE TRIGGER claim_local_after_update AFTER UPDATE ON PaymentOrder WHEN OLD.providerTxnKey IS NULL AND NEW.providerTxnKey IS NOT NULL BEGIN
    INSERT INTO PaymentProviderClaim VALUES(NEW.providerTxnKey,'payment:'||NEW.id,'local-order',NEW.id);
  END`,
  control_insert_guard: `CREATE TRIGGER control_insert_guard BEFORE INSERT ON ControlPaymentOrder BEGIN
    SELECT CASE WHEN typeof(NEW.id)<>'text' OR NEW.id NOT GLOB 'cpo_*' OR length(NEW.id) NOT BETWEEN 5 AND 184 OR instr(NEW.id,char(0))<>0 OR NEW.id GLOB '*[^A-Za-z0-9._-]*'
      OR EXISTS(SELECT 1 FROM PaymentOrder WHERE id COLLATE BINARY=NEW.id COLLATE BINARY) OR EXISTS(SELECT 1 FROM ControlPaymentOrder WHERE id COLLATE BINARY=NEW.id COLLATE BINARY)
      OR typeof(NEW.protocolVersion)<>'integer' OR NEW.protocolVersion<>2 OR typeof(NEW.ledgerInstanceId)<>'text' OR length(NEW.ledgerInstanceId) NOT BETWEEN 1 AND 200 OR instr(NEW.ledgerInstanceId,char(0))<>0 OR NEW.ledgerInstanceId GLOB '*[^A-Za-z0-9._-]*'
      OR typeof(NEW.recipientUserId)<>'text' OR length(NEW.recipientUserId) NOT BETWEEN 1 AND 200 OR instr(NEW.recipientUserId,char(0))<>0 OR NEW.recipientUserId GLOB '*[^A-Za-z0-9._-]*'
      OR NEW.recipientSubject COLLATE BINARY IS NOT ('control:'||NEW.ledgerInstanceId||':'||NEW.recipientUserId) COLLATE BINARY
      OR NEW.channel NOT IN ('wechat','wecom','alipay') OR typeof(NEW.instrument)<>'text' OR NEW.instrument=''
      OR typeof(NEW.amountFen)<>'integer' OR NEW.amountFen NOT BETWEEN 100 AND 5000000 OR NEW.currency IS NOT 'CNY' OR NEW.quoteVersion IS NOT 'CNY_TOPUP_V1' OR NEW.paymentMode IS NOT 'live'
      OR typeof(NEW.merchantAppId)<>'text' OR length(NEW.merchantAppId) NOT BETWEEN 1 AND 200 OR NEW.merchantAppId GLOB '*[^A-Za-z0-9._-]*' OR instr(NEW.merchantAppId,char(0))<>0
      OR typeof(NEW.merchantId)<>'text' OR length(NEW.merchantId) NOT BETWEEN 1 AND 200 OR NEW.merchantId GLOB '*[^A-Za-z0-9._-]*' OR instr(NEW.merchantId,char(0))<>0
      OR typeof(NEW.createdAt)<>'text' OR strftime('%Y-%m-%dT%H:%M:%fZ',NEW.createdAt) IS NOT NEW.createdAt OR typeof(NEW.updatedAt)<>'text' OR strftime('%Y-%m-%dT%H:%M:%fZ',NEW.updatedAt) IS NOT NEW.updatedAt
      OR NEW.providerOrderId IS NOT '' OR NEW.providerTxnKey IS NOT NULL OR NEW.status IS NOT 'pending' OR NEW.controlCreditKey IS NOT '' OR NEW.controlLedgerId IS NOT '' OR NEW.controlWriterEpoch IS NOT NULL OR NEW.controlReceiptCreatedAt IS NOT NULL
      THEN RAISE(ABORT,'invalid_control_order') END;
  END`,
  control_update_guard: `CREATE TRIGGER control_update_guard BEFORE UPDATE ON ControlPaymentOrder BEGIN
    SELECT CASE WHEN NEW.id IS NOT OLD.id OR NEW.protocolVersion IS NOT OLD.protocolVersion OR NEW.ledgerInstanceId IS NOT OLD.ledgerInstanceId OR NEW.recipientUserId IS NOT OLD.recipientUserId OR NEW.recipientSubject IS NOT OLD.recipientSubject
      OR NEW.channel IS NOT OLD.channel OR NEW.instrument IS NOT OLD.instrument OR NEW.amountFen IS NOT OLD.amountFen OR NEW.currency IS NOT OLD.currency OR NEW.quoteVersion IS NOT OLD.quoteVersion OR NEW.paymentMode IS NOT OLD.paymentMode OR NEW.merchantAppId IS NOT OLD.merchantAppId OR NEW.merchantId IS NOT OLD.merchantId OR NEW.createdAt IS NOT OLD.createdAt
      OR typeof(NEW.updatedAt)<>'text' OR strftime('%Y-%m-%dT%H:%M:%fZ',NEW.updatedAt) IS NOT NEW.updatedAt
      OR typeof(NEW.providerOrderId)<>'text' OR (OLD.providerOrderId<>'' AND NEW.providerOrderId IS NOT OLD.providerOrderId)
      OR (OLD.providerTxnKey IS NOT NULL AND NEW.providerTxnKey IS NOT OLD.providerTxnKey)
      OR (NEW.providerTxnKey IS NOT NULL AND (typeof(NEW.providerTxnKey)<>'text' OR NEW.providerOrderId='' OR length(NEW.providerOrderId)>200 OR NEW.providerOrderId GLOB '*[^A-Za-z0-9._-]*' OR instr(NEW.providerOrderId,char(0))<>0 OR NEW.providerTxnKey IS NOT json_array(CASE WHEN NEW.channel='wecom' THEN 'wechat' ELSE NEW.channel END,NEW.merchantId,NEW.providerOrderId)))
      OR (OLD.providerTxnKey IS NULL AND NEW.providerTxnKey IS NOT NULL AND EXISTS(SELECT 1 FROM PaymentProviderClaim WHERE providerTxnKey COLLATE BINARY=NEW.providerTxnKey COLLATE BINARY))
      OR (OLD.controlWriterEpoch IS NOT NULL AND (NEW.controlWriterEpoch IS NOT OLD.controlWriterEpoch OR NEW.controlReceiptCreatedAt IS NOT OLD.controlReceiptCreatedAt OR NEW.controlLedgerId IS NOT OLD.controlLedgerId OR NEW.controlCreditKey IS NOT OLD.controlCreditKey OR NEW.status IS NOT 'paid'))
      OR ((NEW.controlWriterEpoch IS NULL)<>(NEW.controlReceiptCreatedAt IS NULL))
      OR (OLD.controlWriterEpoch IS NULL AND NEW.controlWriterEpoch IS NOT NULL AND (OLD.providerTxnKey IS NULL OR OLD.providerOrderId='' OR NOT EXISTS(SELECT 1 FROM PaymentProviderClaim WHERE providerTxnKey COLLATE BINARY=OLD.providerTxnKey COLLATE BINARY AND ownerKind='control-order' AND ownerOrderId COLLATE BINARY=OLD.id COLLATE BINARY) OR OLD.controlCreditKey IS NOT ('payment:'||OLD.id) OR NEW.controlCreditKey IS NOT OLD.controlCreditKey OR NEW.status IS NOT 'paid' OR typeof(NEW.controlLedgerId)<>'text' OR NEW.controlLedgerId='' OR typeof(NEW.controlWriterEpoch)<>'text' OR NEW.controlWriterEpoch='' OR typeof(NEW.controlReceiptCreatedAt)<>'text' OR NEW.controlReceiptCreatedAt=''))
      OR (OLD.status='closed' AND (NEW.status IS NOT 'closed' OR NEW.providerOrderId IS NOT OLD.providerOrderId OR NEW.providerTxnKey IS NOT OLD.providerTxnKey OR NEW.controlCreditKey IS NOT OLD.controlCreditKey OR NEW.controlLedgerId IS NOT OLD.controlLedgerId OR NEW.controlWriterEpoch IS NOT OLD.controlWriterEpoch OR NEW.controlReceiptCreatedAt IS NOT OLD.controlReceiptCreatedAt))
      OR (NEW.status='closed' AND (OLD.status NOT IN ('pending','closed') OR OLD.providerOrderId IS NOT '' OR NEW.providerOrderId IS NOT '' OR OLD.providerTxnKey IS NOT NULL OR NEW.providerTxnKey IS NOT NULL OR OLD.controlCreditKey IS NOT '' OR NEW.controlCreditKey IS NOT '' OR OLD.controlLedgerId IS NOT '' OR NEW.controlLedgerId IS NOT '' OR OLD.controlWriterEpoch IS NOT NULL OR NEW.controlWriterEpoch IS NOT NULL OR OLD.controlReceiptCreatedAt IS NOT NULL OR NEW.controlReceiptCreatedAt IS NOT NULL OR EXISTS(SELECT 1 FROM PaymentProviderClaim WHERE (ownerKind='control-order' AND ownerOrderId COLLATE BINARY=OLD.id COLLATE BINARY) OR paymentKey COLLATE BINARY=('payment:'||OLD.id) COLLATE BINARY)))
      OR NEW.status NOT IN ('pending','paid','closed')
      OR (NEW.status='paid' AND (NEW.controlWriterEpoch IS NULL OR NEW.controlReceiptCreatedAt IS NULL))
      THEN RAISE(ABORT,'invalid_control_transition') END;
  END`,
  control_after_claim: `CREATE TRIGGER control_after_claim AFTER UPDATE ON ControlPaymentOrder WHEN OLD.providerTxnKey IS NULL AND NEW.providerTxnKey IS NOT NULL BEGIN
    INSERT INTO PaymentProviderClaim VALUES(NEW.providerTxnKey,'payment:'||NEW.id,'control-order',NEW.id);
  END`,
  control_no_delete: `CREATE TRIGGER control_no_delete BEFORE DELETE ON ControlPaymentOrder BEGIN SELECT RAISE(ABORT,'control_order_delete_forbidden'); END`,
  claim_no_update: `CREATE TRIGGER claim_no_update BEFORE UPDATE ON PaymentProviderClaim BEGIN SELECT RAISE(ABORT,'claim_immutable'); END`,
  claim_no_delete: `CREATE TRIGGER claim_no_delete BEFORE DELETE ON PaymentProviderClaim BEGIN SELECT RAISE(ABORT,'claim_immutable'); END`,
  claim_insert_guard: `CREATE TRIGGER claim_insert_guard BEFORE INSERT ON PaymentProviderClaim BEGIN
    SELECT CASE WHEN NEW.paymentKey COLLATE BINARY IS NOT ('payment:'||NEW.ownerOrderId) COLLATE BINARY
      OR EXISTS(SELECT 1 FROM PaymentProviderClaim WHERE providerTxnKey COLLATE BINARY=NEW.providerTxnKey COLLATE BINARY OR paymentKey COLLATE BINARY=NEW.paymentKey COLLATE BINARY OR (ownerKind=NEW.ownerKind AND ownerOrderId=NEW.ownerOrderId))
      OR NOT ((NEW.ownerKind='local-order' AND EXISTS(SELECT 1 FROM PaymentOrder WHERE id COLLATE BINARY=NEW.ownerOrderId COLLATE BINARY AND providerTxnKey COLLATE BINARY=NEW.providerTxnKey COLLATE BINARY))
      OR (NEW.ownerKind='control-order' AND EXISTS(SELECT 1 FROM ControlPaymentOrder WHERE id COLLATE BINARY=NEW.ownerOrderId COLLATE BINARY AND providerTxnKey COLLATE BINARY=NEW.providerTxnKey COLLATE BINARY)))
      THEN RAISE(ABORT,'invalid_global_claim') END;
  END`,
};
export const controlOrderDDL = Object.freeze({ ...objects, ...triggers });
const normalized = (x) => x.trim().replace(/;$/, '');
function verifyLegacyKey(row) {
  try {
    const k=row.providerTxnKey, v=JSON.parse(k);
    const channel=row.channel==='wecom' ? 'wechat' : row.channel;
    return Array.isArray(v) && v.length===3 && v.every((x)=>typeof x==='string' && x.isWellFormed())
      && ['wechat','alipay','unionpay'].includes(v[0]) && v.slice(1).every((x)=>x.length>0 && x.length<=256 && x===x.trim())
      && JSON.stringify(v)===k && v[0]===channel && v[1]===row.merchantId && v[2]===row.providerOrderId;
  } catch { return false; }
}
function assertControlOrderReadyWithDDL(db, expectedDDL) {
  assertPaymentMigrationReady(db);
  for (const [name, ddl] of Object.entries(expectedDDL)) {
    const expectedType = name in objects ? 'table' : 'trigger';
    const actual = db.prepare('SELECT sql FROM sqlite_master WHERE name=? AND type=?').get(name,expectedType)?.sql;
    if (!actual || normalized(actual)!==normalized(ddl)) throw Error('control_order_schema_not_ready');
  }
  for (const table of ['ControlPaymentOrder','PaymentProviderClaim']) {
    for (const index of db.prepare(`PRAGMA index_list("${table}")`).all()) {
      if (!index.unique) continue;
      const keys=db.prepare(`PRAGMA index_xinfo("${index.name.replaceAll('"','""')}")`).all().filter(x=>x.key);
      const names=keys.map(x=>x.name).join(',');
      const allowed=table==='ControlPaymentOrder' ? ['id'] : ['providerTxnKey','paymentKey','ownerKind,ownerOrderId'];
      if (index.partial || !allowed.includes(names) || keys.some(x=>x.coll!=='BINARY')) throw Error('unsupported_control_unique_index');
    }
  }
  const triggersAllowed = new Set([...Object.keys(triggers), 'payment_snapshot_insert','payment_snapshot_update','payment_snapshot_delete']);
  for (const row of db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name IN ('PaymentOrder','ControlPaymentOrder','PaymentProviderClaim')").all()) if (!triggersAllowed.has(row.name)) throw Error('unsupported_payment_trigger');
  if (db.prepare(`SELECT 1 FROM PaymentProviderClaim c WHERE NOT EXISTS
    (SELECT 1 FROM PaymentOrder p WHERE c.ownerKind='local-order' AND p.id=c.ownerOrderId AND p.providerTxnKey=c.providerTxnKey)
    AND NOT EXISTS (SELECT 1 FROM ControlPaymentOrder p WHERE c.ownerKind='control-order' AND p.id=c.ownerOrderId AND p.providerTxnKey=c.providerTxnKey) LIMIT 1`).get()) throw Error('orphan_payment_claim');
  if (db.prepare("SELECT 1 FROM PaymentProviderClaim WHERE paymentKey COLLATE BINARY IS NOT ('payment:'||ownerOrderId) COLLATE BINARY LIMIT 1").get()) throw Error('invalid_payment_claim_key');
  if (db.prepare(`SELECT 1 FROM PaymentOrder p WHERE p.providerTxnKey IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM PaymentProviderClaim c WHERE c.ownerKind='local-order' AND c.ownerOrderId=p.id AND c.providerTxnKey=p.providerTxnKey) LIMIT 1`).get()) throw Error('missing_payment_claim');
  if (db.prepare(`SELECT 1 FROM ControlPaymentOrder p WHERE p.providerTxnKey IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM PaymentProviderClaim c WHERE c.ownerKind='control-order' AND c.ownerOrderId=p.id AND c.providerTxnKey=p.providerTxnKey) LIMIT 1`).get()) throw Error('missing_control_claim');
}
export function assertControlOrderReady(db) {
  assertControlOrderReadyWithDDL(db, controlOrderDDL);
}
export function migrateControlOrders(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    migratePaymentOrdersInTransaction(db);
    const existing = Object.keys(controlOrderDDL).filter((name) => db.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(name));
    if (existing.length) {
      const actual = db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='control_update_guard'").get()?.sql;
      if (actual && normalized(actual) === normalized(legacyDDL.control_update_guard)) {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='claim_local_close_guard'").get()) throw Error('unsupported_payment_trigger');
        assertControlOrderReadyWithDDL(db, legacyDDL);
        db.exec('DROP TRIGGER control_update_guard');
        db.exec(triggers.control_update_guard);
        db.exec(triggers.claim_local_close_guard);
      }
      assertControlOrderReady(db); db.exec('COMMIT'); return;
    }
    if (db.prepare("SELECT 1 FROM PaymentOrder WHERE id GLOB 'cpo_*' LIMIT 1").get()) throw Error('reserved_payment_id_exists');
    const rows = db.prepare('SELECT id,providerTxnKey,channel,merchantId,providerOrderId FROM PaymentOrder WHERE providerTxnKey IS NOT NULL').all();
    for (const row of rows) if (typeof row.providerTxnKey!=='string' || !verifyLegacyKey(row)) throw Error('invalid_historical_provider_key');
    for (const sql of Object.values(objects)) db.exec(sql);
    const add = db.prepare('INSERT INTO PaymentProviderClaim(providerTxnKey,paymentKey,ownerKind,ownerOrderId) VALUES(?,?,?,?)');
    for (const row of rows) add.run(row.providerTxnKey,`payment:${row.id}`,'local-order',row.id);
    for (const sql of Object.values(triggers)) db.exec(sql);
    assertControlOrderReady(db); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
