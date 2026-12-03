import { createHash } from "node:crypto";
import { toolCallBudgetCeiling } from "@/lib/agent/loop-budget";
import { approvedRecordDigest, type ApprovedExecutionSnapshot, type ResolverDependencies } from "./a1-approved-content-resolver";
import type { GrantSql } from "./a1-execution-grant-store";
import { ARTIFACT_NAME_MAX_BYTES, isValidArtifactName } from "./artifact-name";

export type ExecutionPolicyBinding = { runId:string;revisionId:string;revision:number;userId:string;projectId:string;inputHash:string };
export type ReviewedExecutionPolicyInput = ExecutionPolicyBinding & { planJson:string;budgetJson:string };
export type FrozenExecutionPolicySnapshot = ApprovedExecutionSnapshot & {
  approvedPlanJson:string;approvedBudgetJson:string;planBytesSha256:string;budgetBytesSha256:string;
  configNamespace:"a1-execution";configKey:"docker-policy";configVersion:number;configJson:string;configHash:string;
};
type Model = Parameters<ResolverDependencies["verifyA1ModelPolicy"]>[0];
const RESOURCE_KEYS=["total_memory_mib","controller_memory_mib","payload_memory_mib","total_cpu_millis","controller_cpu_millis","payload_cpu_millis","cumulative_cpu_millis","pids","scratch_mib","wall_seconds"] as const;
type Resources=Record<typeof RESOURCE_KEYS[number],number>;
export type CandidateDockerPolicy = {
  schema:1;executorSelector:"a1-broker-docker-v1";policyVersion:"a1-docker-policy-candidate-v1";
  outputPolicyVersion:"a1-output-policy-candidate-v1";image:string;resources:Resources;
};
const OUTPUT_LIMITS={maxFiles:16,maxFileBytes:16*1024*1024,maxTotalBytes:32*1024*1024,maxNameLength:128};
const sha=(s:string)=>createHash("sha256").update(s,"utf8").digest("hex");
function fail(code:string):never {throw new Error(`a1_execution_policy_${code}`);}
function object(v:unknown):Record<string,unknown>{if(!v||typeof v!=="object"||Array.isArray(v))fail("invalid");return v as Record<string,unknown>;}
function parse(s:string):Record<string,unknown>{try{return object(JSON.parse(s));}catch{return fail("invalid_json");}}
function keys(v:Record<string,unknown>,expected:readonly string[]):void{if(Object.keys(v).length!==expected.length||expected.some(k=>!Object.hasOwn(v,k)))fail("fields_invalid");}
function integer(v:unknown,low:number,high=Number.MAX_SAFE_INTEGER):number{
  const n=typeof v==="bigint"?Number(v):v;
  if(typeof n!=="number"||!Number.isSafeInteger(n)||n<low||n>high)fail("integer_invalid");return n;
}
function bindingOf(a:ExecutionPolicyBinding):ExecutionPolicyBinding{
  const b={runId:a.runId,revisionId:a.revisionId,revision:integer(a.revision,1),userId:a.userId,projectId:a.projectId,inputHash:a.inputHash};
  if(![b.runId,b.revisionId,b.userId,b.projectId].every(x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(x))||!/^[a-f0-9]{64}$/.test(b.inputHash))fail("binding_invalid");return b;
}
function bind(v:Record<string,unknown>,b:ExecutionPolicyBinding):void{if(Object.entries(b).some(([k,x])=>v[k]!==x))fail("binding_invalid");}

/** New candidate protocol only: validation is not runtime readiness proof. */
export function validateCandidateDockerPolicy(raw:unknown,planJson:string,budgetJson:string):CandidateDockerPolicy{
  const v=object(raw);keys(v,["schema","executorSelector","policyVersion","outputPolicyVersion","image","resources"]);
  if(v.schema!==1||v.executorSelector!=="a1-broker-docker-v1"||v.policyVersion!=="a1-docker-policy-candidate-v1"||v.outputPolicyVersion!=="a1-output-policy-candidate-v1"
    ||typeof v.image!=="string"||!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,240}@sha256:[a-f0-9]{64}$/.test(v.image))fail("unsupported");
  const r=object(v.resources);keys(r,RESOURCE_KEYS);
  const resources:Resources={
    total_memory_mib:integer(r.total_memory_mib,64,131072),controller_memory_mib:integer(r.controller_memory_mib,16,131072),payload_memory_mib:integer(r.payload_memory_mib,32,131072),
    total_cpu_millis:integer(r.total_cpu_millis,1,256000),controller_cpu_millis:integer(r.controller_cpu_millis,1,256000),payload_cpu_millis:integer(r.payload_cpu_millis,1,256000),
    cumulative_cpu_millis:integer(r.cumulative_cpu_millis,1,604800000),pids:integer(r.pids,1,4096),scratch_mib:integer(r.scratch_mib,1,131072),wall_seconds:integer(r.wall_seconds,1,604800),
  };
  if(resources.controller_memory_mib+resources.payload_memory_mib>resources.total_memory_mib||resources.controller_cpu_millis+resources.payload_cpu_millis>resources.total_cpu_millis
    ||resources.scratch_mib>resources.payload_memory_mib)fail("aggregate_exceeded");
  const p=parse(planJson),budget=parse(budgetJson),params=object(p.params);
  if(params.execution!=="a1")fail("plan_invalid");
  const cpus=BigInt(integer(p.cpus,1)),mem=integer(p.memMb,1),seconds=BigInt(integer(p.timeSec,1));
  const budgetCpu=BigInt(integer(budget.cpuSeconds,1)),budgetMemory=integer(budget.memoryMb,1);
  if(cpus*seconds>budgetCpu||mem>budgetMemory||integer(budget.maxToolCalls,1)>toolCallBudgetCeiling())fail("approved_budget_invalid");integer(budget.maxCostFen,0);
  if(resources.total_memory_mib>mem||resources.total_memory_mib>budgetMemory||BigInt(resources.total_cpu_millis)>cpus*BigInt(1000)
    ||BigInt(resources.cumulative_cpu_millis)>budgetCpu*BigInt(1000)||BigInt(resources.cumulative_cpu_millis)>cpus*seconds*BigInt(1000)||BigInt(resources.wall_seconds)>seconds)fail("resources_exceed_approval");
  const outputs=params.outputFiles??[];
  if(!Array.isArray(outputs)||outputs.length>OUTPUT_LIMITS.maxFiles)fail("outputs_invalid");
  const names=new Set<string>();for(const name of outputs){
    if(!isValidArtifactName(name, ARTIFACT_NAME_MAX_BYTES)||!/\.(csv|tsv|json|txt|png|pdf)$/.test(name)
      ||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)||names.has(name.toLowerCase()))fail("outputs_invalid");names.add(name.toLowerCase());
  }
  return {schema:1,executorSelector:v.executorSelector,policyVersion:v.policyVersion,outputPolicyVersion:v.outputPolicyVersion,image:v.image,resources};
}

async function reread(tx:GrantSql,input:ReviewedExecutionPolicyInput,freeze:boolean):Promise<ExecutionPolicyBinding>{
  const b=bindingOf(input);
  // Caller owns the approval/AgentRun write transaction; do not open another.
  const [row]=await tx.query<{planJson:string;budgetJson:string;inputHash:string;revision:number;runId:string;status:string;approvedByUserId:string;approvedAt:unknown;
    userId:string;projectId:string;approvedPlanRevisionId:string;runInputHash:string;runStatus:string;cancelRequestedAt:unknown}>(`SELECT p.planJson,p.budgetJson,p.inputHash,p.revision,p.runId,p.status,p.approvedByUserId,p.approvedAt,
    r.userId,r.projectId,r.approvedPlanRevisionId,r.inputHash AS runInputHash,r.status AS runStatus,r.cancelRequestedAt
    FROM AgentPlanRevision p JOIN AgentRun r ON r.id=p.runId WHERE p.id=? AND r.id=?`,b.revisionId,b.runId);
  if(!row||row.planJson!==input.planJson||row.budgetJson!==input.budgetJson||row.inputHash!==b.inputHash||Number(row.revision)!==b.revision
    ||row.userId!==b.userId||row.projectId!==b.projectId||row.approvedPlanRevisionId!==b.revisionId||row.runInputHash!==b.inputHash
    ||row.status!=="approved"||row.approvedByUserId!==b.userId||row.approvedAt==null||row.cancelRequestedAt!=null||(freeze&&row.runStatus!=="approving"))fail("approval_drift");
  return b;
}
async function modelApproval(tx:GrantSql,b:ExecutionPolicyBinding):Promise<NonNullable<Model>>{
  const [raw]=await tx.query<NonNullable<Model>>("SELECT runId,revisionId,revision,userId,projectId,inputHash,configVersion,configHash,policyJson,policyHash FROM AgentModelApproval WHERE runId=?",b.runId);
  if(!raw)fail("model_missing");const m={...raw,revision:integer(raw.revision,1),configVersion:integer(raw.configVersion,1)};
  bind(m,b);if(sha(m.policyJson)!==m.policyHash||!/^[a-f0-9]{64}$/.test(m.configHash))fail("model_changed");
  const body=parse(m.policyJson);bind(body,b);
  if(body.schemaVersion!==1||body.payer!=="platform"||body.configVersion!==m.configVersion||body.configHash!==m.configHash||body.configNamespace!=="model-routing"||body.configKey!=="a1-platform-model-policy")fail("model_changed");return m;
}
function build(b:ExecutionPolicyBinding,planJson:string,budgetJson:string,modelHash:string,version:unknown,configJson:string):FrozenExecutionPolicySnapshot{
  const configVersion=integer(version,1),policy=validateCandidateDockerPolicy(parse(configJson),planJson,budgetJson),configHash=sha(configJson);
  const planBytesSha256=sha(planJson),budgetBytesSha256=sha(budgetJson);
  const executionPolicyJson=JSON.stringify({schema:1,configNamespace:"a1-execution",configKey:"docker-policy",configVersion,configHash,policy,
    outputLimits:OUTPUT_LIMITS,planBytesSha256,budgetBytesSha256});
  return {schema:1,...b,approvedPlanJson:planJson,approvedBudgetJson:budgetJson,planBytesSha256,budgetBytesSha256,
    planDigest:approvedRecordDigest(parse(planJson)),budgetDigest:approvedRecordDigest(parse(budgetJson)),modelPolicyDigest:modelHash,
    imageDigest:policy.image.slice(policy.image.lastIndexOf("@")+1),executionPolicyJson,executionPolicyDigest:approvedRecordDigest(parse(executionPolicyJson)),
    configNamespace:"a1-execution",configKey:"docker-policy",configVersion,configJson,configHash};
}

/** After model freeze, inside the SAME approval transaction. Returns the value
 * to persist as approval_evidence.executionPolicy; does not write or fund. */
export async function freezeExecutionPolicySnapshot(tx:GrantSql,input:ReviewedExecutionPolicyInput,verifyModel:ResolverDependencies["verifyA1ModelPolicy"]):Promise<FrozenExecutionPolicySnapshot>{
  const b=await reread(tx,input,true),model=await modelApproval(tx,b);verifyModel(model,b);
  const rows=await tx.query<{version:number;valueJson:string}>("SELECT version,valueJson FROM PlatformConfig WHERE namespace=? AND key=?","a1-execution","docker-policy");
  if(rows.length!==1)fail("config_missing_or_ambiguous");return build(b,input.planJson,input.budgetJson,model.policyHash,rows[0].version,rows[0].valueJson);
}

/** Resolver readSnapshot adapter. Uses frozen event bytes only, never live config
 * or environment fallback. The resolver separately verifies model semantics. */
export async function readFrozenExecutionPolicySnapshot(tx:GrantSql,a:ReviewedExecutionPolicyInput):Promise<FrozenExecutionPolicySnapshot>{
  const b=await reread(tx,{...bindingOf(a),planJson:a.planJson,budgetJson:a.budgetJson},false),model=await modelApproval(tx,b);
  const rows=await tx.query<{payloadJson:string}>("SELECT payloadJson FROM AgentRunEvent WHERE runId=? AND type='approval_evidence'",b.runId);
  const events=rows.map(r=>parse(r.payloadJson)).filter(e=>e.revision===b.revision);
  if(events.length!==1)fail("evidence_missing_or_ambiguous");const event=events[0];
  if(event.inputHash!==b.inputHash||event.approvedByUserId!==b.userId)fail("evidence_binding_invalid");
  if(!event.executionPolicy)fail("snapshot_missing");const stored=object(event.executionPolicy);bind(stored,b);
  if(typeof stored.configJson!=="string")fail("snapshot_invalid");
  const expected=build(b,a.planJson,a.budgetJson,model.policyHash,stored.configVersion,stored.configJson);
  keys(stored,Object.keys(expected));
  if(Object.entries(expected).some(([key,value])=>stored[key]!==value))fail("snapshot_changed");
  return expected;
}
