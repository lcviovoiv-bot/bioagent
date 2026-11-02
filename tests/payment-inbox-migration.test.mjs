import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {readFileSync,mkdtempSync,rmSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';import {spawnSync} from 'node:child_process';
import {migrateControlOrders} from '../scripts/control-order-migration.mjs';import {assertPaymentInboxReady} from '../src/lib/payments/recovery-inbox.mjs';
const old=JSON.parse(readFileSync(new URL('../scripts/payment-inbox-v1-ddl.json',import.meta.url),'utf8'));
const cli=new URL('../scripts/payment-inbox-migration.mjs',import.meta.url).pathname.replace(/^\/(?:([A-Za-z]:))/, '$1');
function fixture(fn){const dir=mkdtempSync(join(tmpdir(),'payment-inbox-upgrade-')),path=join(dir,'db.sqlite'),db=new DatabaseSync(path);try{db.exec('PRAGMA foreign_keys=ON');db.exec("CREATE TABLE PaymentOrder(id TEXT PRIMARY KEY NOT NULL,userId TEXT NOT NULL,channel TEXT NOT NULL,instrument TEXT NOT NULL DEFAULT 'default',amountFen INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',providerOrderId TEXT NOT NULL DEFAULT '',controlCreditStatus TEXT NOT NULL DEFAULT 'none',controlLedgerId TEXT NOT NULL DEFAULT '',controlCreditKey TEXT NOT NULL DEFAULT '')");migrateControlOrders(db);fn(db,path)}finally{db.close();rmSync(dir,{recursive:true,force:true})}}
const run=(mode,path)=>spawnSync(process.execPath,[cli,mode,path],{encoding:'utf8'});
test('offline inbox migration installs or upgrades the exact prior schema without rewriting cases',()=>{
 for(const upgrade of [false,true])fixture((db,path)=>{
  if(upgrade){for(const sql of old)db.exec(sql);db.exec("INSERT INTO PaymentNoticeInbox VALUES('wechat','live','merchant','txn','order','app',100,'CNY','key','ref','2026-11-02T00:00:00.000Z')");db.exec("INSERT INTO PaymentRecoveryCase VALUES('case','wechat','live','merchant','txn','pending',0,NULL,NULL,0,0,1000,'review')")}
  assert.equal(run('--apply',path).status,0);assertPaymentInboxReady(db);assert.equal(run('--apply',path).status,0);assert.equal(run('--check',path).status,0);
  if(upgrade)assert.equal(db.prepare('SELECT evidenceRef FROM PaymentNoticeInbox').get().evidenceRef,'ref');
 });
});
test('offline migration refuses tampered previous schema and rolls back additions',()=>fixture((db,path)=>{
 for(const sql of old)db.exec(sql);db.exec('DROP TRIGGER payment_inbox_no_update');db.exec('CREATE TRIGGER payment_inbox_no_update BEFORE UPDATE ON PaymentNoticeInbox BEGIN SELECT 1; END');
 assert.notEqual(run('--apply',path).status,0);assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='PaymentEncryptedEvidence'").get().n,0);
}));
