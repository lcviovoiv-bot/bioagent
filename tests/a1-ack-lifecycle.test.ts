import {test} from "node:test";
import assert from "node:assert/strict";
import {executeApprovedPlan,type ApprovedExecution} from "../services/biomni-worker/adapter";
import type {A1DispatchEnvelope} from "../src/lib/agent/runtime/a1-dispatch-authority";

test("authorized acknowledgement keeps cancellation active; malformed acknowledgements never reach observer",async()=>{
 const oldFetch=globalThis.fetch,oldUrl=process.env.BIOGENIUS_A1_WORKER_URL,oldToken=process.env.BIOGENIUS_A1_WORKER_TOKEN;
 process.env.BIOGENIUS_A1_WORKER_URL="http://127.0.0.1:4981";process.env.BIOGENIUS_A1_WORKER_TOKEN="synthetic";
 try{
  for(const mode of ["accepted","duplicate","wrong-dispatch","completed","already-aborted","missing-observer","http-failure"]){
   const controller=new AbortController();let digest="",posts=0,deletes=0,waits=0;
   const input:ApprovedExecution={runId:"fixture-run",revision:1,inputHash:"a".repeat(64),userId:"fixture-user",projectId:"fixture-project",budget:{cpuSeconds:10,memoryMb:256,maxToolCalls:1},plan:{params:{execution:"a1"}},signal:controller.signal,onEvent:async()=>{},
    prepareA1Dispatch:async requestDigest=>{digest=requestDigest;return {ticket:"synthetic",dispatchId:"fixture-dispatch",requestDigest,approvedContentDigest:"b".repeat(64),expiresAt:Date.now()+30000,holder:{executionId:"execution",instance:"instance",startNonce:"nonce",epoch:1}} satisfies A1DispatchEnvelope;},
    waitA1Completion:async()=>{waits++;controller.abort();await new Promise(r=>setImmediate(r));throw new Error("a1_execution_outcome_unknown");}};
   if(mode==="missing-observer")delete input.waitA1Completion;
   globalThis.fetch=async(_url,init)=>{
    if(init?.method==="DELETE"){deletes++;assert.equal(init.redirect,"error");assert.ok(init.signal);return new Response("{}",{status:200});}
    posts++;assert.equal(init?.redirect,"error");
    if(mode==="http-failure")return new Response("not json",{status:503});
    const ack={status:mode==="completed"?"completed":"accepted",runId:input.runId,revision:1,requestDigest:digest,dispatchId:mode==="wrong-dispatch"?"other":"fixture-dispatch"};
    const json=JSON.stringify(ack);return new Response(mode==="duplicate"?json.replace('{','{"status":"accepted",'):json,{status:202});
   };
   if(mode==="already-aborted")controller.abort();
   await assert.rejects(executeApprovedPlan(input),/a1_execution_(outcome_unknown|monitor_required)/);
   assert.equal(waits,mode==="accepted"?1:0);assert.equal(deletes,mode==="accepted"?1:0);assert.equal(posts,["already-aborted","missing-observer"].includes(mode)?0:1);
  }
 }finally{globalThis.fetch=oldFetch;if(oldUrl===undefined)delete process.env.BIOGENIUS_A1_WORKER_URL;else process.env.BIOGENIUS_A1_WORKER_URL=oldUrl;if(oldToken===undefined)delete process.env.BIOGENIUS_A1_WORKER_TOKEN;else process.env.BIOGENIUS_A1_WORKER_TOKEN=oldToken;}
});
