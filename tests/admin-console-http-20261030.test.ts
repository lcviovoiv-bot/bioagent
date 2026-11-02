import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { BIOAGENT_ADMIN_CATALOG } from '../src/lib/ops/biomni/catalog';
import { action, cleanup, prepareFixture, startNext, stop, verifyFixture, type Fixture } from './helpers/admin-http-fixture-20261030';

test('actual loopback Next HTTP: console 28 sections and page shells', {timeout:660000,skip:process.env.BIOGENIUS_RUN_ADMIN_HTTP!=='1'},async(t)=>{
  // One deadline starts before client generation; node:test cancellation also
  // propagates to child processes, readiness waits, actions and HTTP requests.
  const signal=AbortSignal.any([t.signal,AbortSignal.timeout(600000)]);
  // Optional manifest is created only by this test's prepare-only factory.
  const fixture:Fixture=process.env.ADMIN_HTTP_PREPARED ? JSON.parse(await readFile(process.env.ADMIN_HTTP_PREPARED,'utf8')) as Fixture : await prepareFixture(signal);
  await verifyFixture(fixture);
  const server=await startNext(fixture,signal).catch(error=>{console.error('Retained HTTP fixture before startup:',fixture.root);throw error;});
  let success=false;
  const observations:Record<string,unknown>[]=[];
  const request=async(route:string,role?:string)=>{
    signal.throwIfAborted();
    const response=await fetch(server.base+route,{headers:role?{cookie:`zs_ops=${fixture.nonce}-${role}`}:{},signal:AbortSignal.any([signal,AbortSignal.timeout(45000)]),redirect:'manual'});
    return response;
  };
  const api=async(section:string,role?:string)=>request('/api/ops/biomni/console?section='+encodeURIComponent(section)+'&take=1&days=1',role);
  try {
    const deadline=Date.now()+150000;
    let ready=false;
    while(Date.now()<deadline){
      signal.throwIfAborted();
      if(server.child.exitCode!==null)throw Error('Next exited before ready: '+server.log());
      try{
        const response=await api('users');
        if(response.status>=500){
          const text=await response.text();
          const summary={status:response.status,contentType:response.headers.get('content-type'),bytes:Buffer.byteLength(text),sha256:createHash('sha256').update(text).digest('hex')};
          console.error('READINESS_HTTP_FAILURE '+JSON.stringify(summary));
          throw new Error('readiness HTTP server failure');
        }
        if(response.status===401 && response.headers.get('content-type')?.includes('application/json')){
          const body=await response.json();assert.equal(typeof body.error,'string');ready=true;break;
        }
      }catch(error){signal.throwIfAborted();if(Date.now()>=deadline || (error instanceof Error && error.message==='readiness HTTP server failure'))throw error;}
      await delay(1000,undefined,{signal});
    }
    assert(ready,'Next API never became HTTP-ready');
    // Strong DB-binding evidence: unique synthetic user through HTTP plus exact
    // audit delta observed by a separate process using the private client.
    const before=await action(fixture,'inspect',signal);
    const userResponse=await api('users','super');assert.equal(userResponse.status,200);
    const userBody=await userResponse.json();assert.equal(userBody.rows[0].id,fixture.nonce);
    const after=await action(fixture,'inspect',signal);assert.equal(Number(after.auditCount),Number(before.auditCount)+1);
    const unavailable=new Set(['llm-metrics','compactions','invitations','shared-drives','apps','coupons','prompt-debug','evaluations','enterprise-signal','bms-signal']);
    for(const entry of BIOAGENT_ADMIN_CATALOG){
      for(const [role,expected] of [['anonymous',401],['ordinary',403],['revoked',401],['super',200]] as const){
        const response=await api(entry.id,role==='anonymous'?undefined:role);
        assert.equal(response.status,expected,`${entry.id}/${role}`);
        assert.match(response.headers.get('cache-control')??'',/no-store/);
        assert(response.headers.get('content-type')?.includes('application/json'));
        const body=await response.json();
        if(role==='super'){
          assert.equal(body.section,entry.id);assert(body.rows.length<=1);
          assert.equal(body.availability==='unavailable',unavailable.has(entry.id));
          if(unavailable.has(entry.id)){assert.deepEqual(body.rows,[]);assert.deepEqual(body.metrics,[]);}
          assert(!JSON.stringify(body).includes('PRIVATE_'));
        }else assert.equal(typeof body.error,'string');
        observations.push({section:entry.id,role,status:response.status,cacheControl:response.headers.get('cache-control'),availability:body.availability??null});
      }
    }
    const sectionAudits=await action(fixture,'inspect',signal);assert.equal(Number(sectionAudits.auditCount),Number(after.auditCount)+28);
    // Revocation happens between HTTP requests, not during one in-flight request.
    await action(fixture,'revoke',signal);const revoked=await api('users','super');assert.equal(revoked.status,401);assert.match(revoked.headers.get('cache-control')??'',/no-store/);
    await action(fixture,'restore',signal);
    const countBeforeFailure=Number((await action(fixture,'inspect',signal)).auditCount);
    await action(fixture,'audit-fail',signal);
    try{
      const failure=await api('users','super');assert.equal(failure.status,503);assert.match(failure.headers.get('cache-control')??'',/no-store/);
      assert.deepEqual(await failure.json(),{error:'admin_console_unavailable'});
      assert.equal(Number((await action(fixture,'inspect',signal)).auditCount),countBeforeFailure);
    }finally{if(!signal.aborted)await action(fixture,'audit-restore',signal);}
    const recovered=await api('users','super');assert.equal(recovered.status,200);assert.equal(Number((await action(fixture,'inspect',signal)).auditCount),countBeforeFailure+1);
    const pages=[];
    for(const entry of BIOAGENT_ADMIN_CATALOG){
      const response=await request('/admin/'+entry.id,'super');assert.equal(response.status,200,entry.id);
      assert(response.headers.get('content-type')?.includes('text/html'));const html=await response.text();assert(html.includes('管理后台'));
      pages.push({path:'/admin/'+entry.id,status:response.status,htmlShell:true,hydrationVerified:false});
    }
    console.log('HTTP_RESULT '+JSON.stringify({transport:'real HTTP to loopback Next dev --webpack',port:new URL(server.base).port,privateDatabaseVerified:true,privateClientPreload:true,sections:observations,pages,requestBoundaryRevocation:true,inFlightRevocationVerified:false,auditFailureRecovery:true,productionVerified:false,browserHydrationVerified:false,engine:(await action(fixture,'inspect',signal)).engine}));
    success=true;
  }finally{
    const closed=await stop(server.child);
    const evidence=process.env.ADMIN_HTTP_SERVER_LOG;
    if(evidence)await writeFile(evidence,server.log());else console.log('NEXT_LOG\n'+server.log());
    if(success&&closed)await cleanup(fixture);else console.error('Retained HTTP fixture',fixture.root,'server close confirmed',closed);
    assert(closed,'owned Next process close not confirmed; fixture retained');
  }
});
