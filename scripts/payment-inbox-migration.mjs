// Offline only: target an existing, explicitly named SQLite database.
import { DatabaseSync } from 'node:sqlite';
import { isAbsolute } from 'node:path';
import { lstatSync,readFileSync } from 'node:fs';
import { assertControlOrderReady } from './control-order-migration.mjs';
import { paymentInboxDDL, assertPaymentInboxReady } from '../src/lib/payments/recovery-inbox.mjs';
const [mode,path,...rest]=process.argv.slice(2);
if (!['--apply','--check'].includes(mode) || !path || !isAbsolute(path) || rest.length || !lstatSync(path).isFile()) { console.error('usage: node payment-inbox-migration.mjs (--apply|--check) ABSOLUTE_EXISTING_DB'); process.exitCode=2; }
else {
 let db;
 try {
  db=new DatabaseSync(path,{readOnly:mode==='--check'});db.exec('PRAGMA foreign_keys=ON');
  if(mode==='--check') { assertControlOrderReady(db);assertPaymentInboxReady(db); }
  else {
   db.exec('BEGIN IMMEDIATE');
   try {
    assertControlOrderReady(db);
    let ready=false;try {assertPaymentInboxReady(db);ready=true;} catch {}
    if(!ready) {
     const prior=JSON.parse(readFileSync(new URL('./payment-inbox-v1-ddl.json',import.meta.url),'utf8'));
     const existing=db.prepare("SELECT 1 FROM sqlite_master WHERE name='PaymentNoticeInbox'").get();
     if(existing) assertPaymentInboxReady(db,prior);
     const names=new Set(existing?prior.map(sql=>/^CREATE (?:TABLE|TRIGGER) ([A-Za-z0-9_]+)/.exec(sql)[1]):[]);
     for(const sql of paymentInboxDDL) {
      const name=/^CREATE (?:TABLE|TRIGGER) ([A-Za-z0-9_]+)/.exec(sql)[1];
      if(!names.has(name)) db.exec(sql);
     }
     assertPaymentInboxReady(db);
    }
    db.exec('COMMIT');
   } catch(e) {db.exec('ROLLBACK');throw e;}
  }
  console.log(mode==='--apply'?'payment_inbox_installed':'payment_inbox_ready');
 } catch(e) { console.error('payment_inbox_migration_failed');process.exitCode=1; }
 finally { db?.close(); }
}
