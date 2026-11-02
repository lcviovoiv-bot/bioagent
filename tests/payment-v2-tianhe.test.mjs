import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {run,localUrl,pgConfig,safeChild,safeHeader} from '../scripts/payment-v2-tianhe.mjs';
test('loopback IP only; origins with user info, paths, hosts, or TLS are rejected',()=>{
 assert.equal(localUrl('http://127.0.0.1:19000'),'http://127.0.0.1:19000');
 for(const x of ['http://localhost:19000','http://example.com','http://127.0.0.1:3/a','http://user@127.0.0.1','https://127.0.0.1']) assert.throws(()=>localUrl(x));
});
test('PostgreSQL requires loopback and a clearly isolated database name',()=>{
 const c=pgConfig('postgresql://user:secret@127.0.0.1:5432/codex_payment_it_case1'); assert.equal(c.PGDATABASE,'codex_payment_it_case1');
 for(const x of ['postgresql://u:p@localhost/codex_payment_it_x','postgresql://u:p@127.0.0.1/production','postgresql://u:p@127.0.0.1/codex_payment_it_x?host=remote'])assert.throws(()=>pgConfig(x));
});
test('fixture file must resolve inside explicitly named root',()=>{
 const path=fileURLToPath(import.meta.url),root=dirname(path);assert.equal(safeChild(root,path),path);assert.throws(()=>safeChild(root,resolve(root,'..','scripts','payment-v2-tianhe.mjs')));
});
test('refuses to start without both explicit disposable and egress attestations',async()=>{
 let calls=0;const original=globalThis.fetch;globalThis.fetch=async()=>{calls++;throw Error('must not fetch')};
 try {await assert.rejects(run({}),/attestations/);await assert.rejects(run({PAYMENT_IT_ACK:'DISPOSABLE_LOOPBACK_SYNTHETIC_ONLY'}),/attestations/);assert.equal(calls,0)}finally{globalThis.fetch=original}
});
test('control characters in credentials are rejected without echoing the value',()=>{assert.throws(()=>safeHeader('private\r\nvalue'),e=>e.message==='invalid sensitive header');assert.equal(safeHeader('fixture=abc'),'fixture=abc')});
