import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash, generateKeyPairSync} from 'node:crypto';
import {RUNTIME_PRINCIPAL_DDL,EXECUTION_TICKET_KEY_DDL,authenticateRuntimePrincipal,readActiveRuntimePrincipal,readActiveExecutionTicketKeys} from '../src/lib/agent/runtime/a1-runtime-principal';
const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite');
const bearer=Buffer.alloc(32,7).toString('base64url');
const token=createHash('sha256').update(bearer,'ascii').digest('hex');
function fixture(){
 const db=new DatabaseSync(':memory:');db.exec(RUNTIME_PRINCIPAL_DDL+';'+EXECUTION_TICKET_KEY_DDL);
 db.prepare("INSERT INTO A1RuntimePrincipal VALUES(?,?,?,?,?,?,?,'active')").run('p',token,'i','d','s','k','a'.repeat(64));
 return {db,tx:{execute:async(s:string,...v:any[])=>Number(db.prepare(s).run(...v).changes),query:async<T>(s:string,...v:any[])=>db.prepare(s).all(...v) as T[]}};
}
test('main principal authentication and revocation remain effective',async()=>{
 const {db,tx}=fixture();try{assert.equal((await authenticateRuntimePrincipal(tx,bearer)).id,'p');assert.equal((await readActiveRuntimePrincipal(tx,'p')).id,'p');db.exec("UPDATE main.A1RuntimePrincipal SET status='revoked'");await assert.rejects(authenticateRuntimePrincipal(tx,bearer));await assert.rejects(readActiveRuntimePrincipal(tx,'p'));}finally{db.close();}
});
for(const kind of ['TABLE','VIEW']) for(const name of ['A1RuntimePrincipal','a1runtimeprincipal']) test(`reject ${kind} TEMP principal shadow ${name}`,async()=>{
 const {db,tx}=fixture();try{
  db.exec(`CREATE TEMP ${kind} ${name} AS SELECT * FROM main.A1RuntimePrincipal`);
  db.exec("UPDATE main.A1RuntimePrincipal SET status='revoked'");
  await assert.rejects(authenticateRuntimePrincipal(tx,bearer),/runtime_principal_schema_not_ready/);
  await assert.rejects(readActiveRuntimePrincipal(tx,'p'),/runtime_principal_schema_not_ready/);
 }finally{db.close();}
});
test('ticket registry reads main keys and refuses case-varied TEMP replacement',async()=>{
 const {db,tx}=fixture();try{
  const pem=generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey.export({format:'pem',type:'spki'}).toString();
  db.prepare("INSERT INTO A1ExecutionTicketKey VALUES(?,?,?,?,'active',10,1000)").run('k',pem,'issuer','audience');
  assert.equal((await readActiveExecutionTicketKeys(tx,100)).length,1);
  db.exec('CREATE TEMP TABLE a1executionticketkey AS SELECT * FROM main.A1ExecutionTicketKey');
  db.exec("UPDATE main.A1ExecutionTicketKey SET status='revoked'");
  await assert.rejects(readActiveExecutionTicketKeys(tx,100),/runtime_principal_schema_not_ready/);
  db.exec('DROP TABLE temp.a1executionticketkey');assert.deepEqual(await readActiveExecutionTicketKeys(tx,100),[]);
 }finally{db.close();}
});
