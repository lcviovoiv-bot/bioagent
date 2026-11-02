import { test } from "node:test";
import assert from "node:assert/strict";
import { executeApprovedPlan } from "../services/biomni-worker/adapter";
import { computeRpcRequestDigest } from "../services/biomni-worker/worker";
const input={runId:"dispatch-envelope-test",inputHash:"a".repeat(64),revision:1,budget:{cpuSeconds:30,memoryMb:1024,maxToolCalls:1},
 plan:{params:{execution:"a1",ticket:"forged",holder:{epoch:999}}},userId:"owner",projectId:"project",signal:new AbortController().signal,onEvent:async()=>undefined};
test("adapter protects authority headers and unchanged effect digest; legacy success is unknown",async()=>{
 const oldUrl=process.env.BIOGENIUS_A1_WORKER_URL,oldToken=process.env.BIOGENIUS_A1_WORKER_TOKEN,oldPolicy=process.env.BIOGENIUS_A1_DATA_POLICY,oldFetch=globalThis.fetch;
 process.env.BIOGENIUS_A1_WORKER_URL="http://127.0.0.1:4981";process.env.BIOGENIUS_A1_WORKER_TOKEN="test";delete process.env.BIOGENIUS_A1_DATA_POLICY;
 let requests=0;const before=JSON.stringify(input.plan);let observedDigest="";
 globalThis.fetch=(async(_url,init)=>{
  assert.equal(new URL(String(_url)).pathname,"/v2/authorized-runs/execute","A1 never reaches the legacy executor");
  assert.equal(init?.redirect,"error","A1 cannot follow an endpoint redirect");
  requests++;const headers=new Headers(init?.headers);const body=JSON.parse(String(init?.body));
  assert.equal(headers.get("x-biogenius-execution-ticket"),"trusted-ticket");assert.equal(headers.get("x-biogenius-dispatch-id"),"trusted-dispatch");
  assert.equal(JSON.parse(headers.get("x-biogenius-execution-holder")!).epoch,42);
  assert.deepEqual(body.plan,input.plan);assert.equal(body.ticket,undefined);assert.equal(body.holder,undefined);
  assert.equal(headers.get("x-biogenius-request-digest"),observedDigest);
  return Response.json({status:"completed",text:"legacy response ignored authorization"});
 }) as typeof fetch;
 try{
  await assert.rejects(executeApprovedPlan(input),/dispatch_authority_required/);assert.equal(requests,0);
  await assert.rejects(executeApprovedPlan({...input,waitA1Completion:async()=>{throw Error("unexpected_monitor_for_legacy_response");},prepareA1Dispatch:async requestDigest=>{
   observedDigest=requestDigest;return {ticket:"trusted-ticket",dispatchId:"trusted-dispatch",requestDigest,approvedContentDigest:"b".repeat(64),expiresAt:Date.now()+30000,holder:{executionId:"exec",instance:"instance",startNonce:"nonce",epoch:42}};
  }}),/a1_execution_outcome_unknown/);
  assert.equal(requests,1);assert.equal(observedDigest,computeRpcRequestDigest(input));assert.equal(JSON.stringify(input.plan),before);
 }finally{globalThis.fetch=oldFetch;for(const [name,value]of Object.entries({BIOGENIUS_A1_WORKER_URL:oldUrl,BIOGENIUS_A1_WORKER_TOKEN:oldToken,BIOGENIUS_A1_DATA_POLICY:oldPolicy}))if(value===undefined)delete process.env[name];else process.env[name]=value;}
});
test("A1 status and cancellation stay in v2 without legacy fallback",async()=>{
 const {getApprovedRunStatus}=await import("../services/biomni-worker/adapter");
 const saved={url:process.env.BIOGENIUS_A1_WORKER_URL,token:process.env.BIOGENIUS_A1_WORKER_TOKEN,policy:process.env.BIOGENIUS_A1_DATA_POLICY,fetch:globalThis.fetch};
 process.env.BIOGENIUS_A1_WORKER_URL="http://127.0.0.1:4981";process.env.BIOGENIUS_A1_WORKER_TOKEN="test";delete process.env.BIOGENIUS_A1_DATA_POLICY;
 const controller=new AbortController(),calls:Array<[string,string]>=[];
 globalThis.fetch=(async(url,init)=>{
  assert.equal(init?.redirect,"error","A1 POST/DELETE/GET must all reject redirects");
  calls.push([init?.method??"GET",new URL(String(url)).pathname]);
  if(init?.method==="POST")controller.abort();
  return Response.json({error:"not_found"},{status:404});
 }) as typeof fetch;
 try{
  await assert.rejects(executeApprovedPlan({...input,signal:controller.signal,waitA1Completion:async()=>{throw Error("unexpected_monitor_for_failed_response");},prepareA1Dispatch:async requestDigest=>({ticket:"trusted",dispatchId:"dispatch",requestDigest,approvedContentDigest:"b".repeat(64),expiresAt:Date.now()+30000,holder:{executionId:"e",instance:"i",startNonce:"n",epoch:1}})}),/a1_execution_outcome_unknown/);
  assert.equal(await getApprovedRunStatus(input),null);
  assert.deepEqual(calls,[["POST","/v2/authorized-runs/execute"],["DELETE",`/v2/authorized-runs/${input.runId}`],["GET",`/v2/authorized-runs/${input.runId}`]]);
 }finally{globalThis.fetch=saved.fetch;for(const[name,value]of Object.entries({BIOGENIUS_A1_WORKER_URL:saved.url,BIOGENIUS_A1_WORKER_TOKEN:saved.token,BIOGENIUS_A1_DATA_POLICY:saved.policy}))if(value===undefined)delete process.env[name];else process.env[name]=value;}
});
