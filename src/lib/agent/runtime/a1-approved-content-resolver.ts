import { createHash } from "node:crypto";
import { toolCallBudgetCeiling } from "@/lib/agent/loop-budget";
import { validateApprovedContent, type ApprovedContent } from "./a1-approved-content";
import type { HashableInputFile } from "./store";
import type { RunSpec } from "./run-spec";
import type { GrantSql, ReadApprovedManifest } from "./a1-execution-grant-store";

type Authority = Parameters<ReadApprovedManifest>[1];
type Binding = { runId: string; revisionId: string; revision: number; userId: string; projectId: string; inputHash: string };
type InputPlan = { id: string; projectId: string; pipelineId: string; paramsJson: string; cpus: number; memMb: number; timeSec: number; sampleCount?: number };
type InputFile = { id: string; name: string; kind: string; relPath: string; size: bigint; sha256: string };
type ModelApproval = Binding & { configVersion: number; configHash: string; policyJson: string; policyHash: string };
/** Must have been frozen by the approval transaction, never derived from dispatch
 * env or transport. Its persistence/approval route integration is intentionally
 * not supplied here: missing snapshots fail closed. */
export type ApprovedExecutionSnapshot = Binding & {
  schema: 1; planDigest: string; budgetDigest: string; modelPolicyDigest: string;
  imageDigest: string; executionPolicyJson: string; executionPolicyDigest: string;
};
export type ResolverDependencies = {
  readSnapshot(tx: GrantSql, authority: Authority): Promise<ApprovedExecutionSnapshot | null>;
  /** Production must pass runtime/store.ts hashPlanInputRecords unchanged. */
  hashPlanInputRecords(plan: InputPlan, files: readonly InputFile[]): string;
  /** Production must pass runtime/run-spec.ts hashRunSpecRecords unchanged. */
  hashRunSpecRecords(spec: RunSpec, files: readonly HashableInputFile[]): string;
  /** Production must pass runtime/a1-model-policy.ts verifyA1ModelPolicy unchanged. */
  verifyA1ModelPolicy(row: ModelApproval | null, binding: Binding): void;
};
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
function fail(code: string): never { throw new Error(`approved_content_${code}`); }
function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) fail("json_invalid");
  return v as Record<string, unknown>;
}
function parse(s: string): Record<string, unknown> {
  try { return obj(JSON.parse(s)); } catch { return fail("json_invalid"); }
}
/** Same sorted-key JSON digest as runtime/store.ts digest for JSON values. */
export function approvedRecordDigest(value: unknown): string {
  function stable(v: unknown): string {
    if (v === null || typeof v === "boolean" || typeof v === "string") return JSON.stringify(v);
    if (typeof v === "number" && Number.isFinite(v)) return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
    if (v && typeof v === "object") return `{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
    return fail("json_invalid");
  }
  return sha(stable(value));
}
function integer(v: unknown, min = 1): number {
  const n = typeof v === "bigint" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min) fail("integer_invalid");
  return n;
}
function match(row: Record<string, unknown>, b: Binding): void {
  if (Object.entries(b).some(([k,v]) => row[k] !== v)) fail("binding_invalid");
}
function outputs(params: Record<string, unknown>): string[] {
  const raw=params.outputFiles ?? [];
  // Match the approved-content and scientific-adapter 180-character bound.
  if (!Array.isArray(raw) || raw.length>16) fail("outputs_invalid");
  const names=raw.map(x=>{
    if (typeof x!=="string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/.test(x)
      || !/\.(csv|tsv|json|txt|png|pdf)$/i.test(x)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x)) fail("outputs_invalid");
    return x;
  });
  if (new Set(names.map(x=>x.toLowerCase())).size!==names.length) fail("outputs_invalid");
  return names;
}

/** Invoke only as ExecutionGrantStore's resolver: the store already holds the
 * AgentRun write lock. Every SQL read uses that same transaction. */
export function createApprovedContentResolver(deps: ResolverDependencies): ReadApprovedManifest {
  return async (tx,a) => {
    const binding: Binding={runId:a.runId,revisionId:a.revisionId,revision:integer(a.revision),userId:a.userId,projectId:a.projectId,inputHash:a.inputHash};
    if (a.approvedPlanRevisionId!==a.revisionId || a.revisionStatus!=="approved" || a.approvedByUserId!==a.userId || a.approvedAt==null) fail("approval_missing");
    const plan=parse(a.planJson), budget=parse(a.budgetJson), params=obj(plan.params);
    if (params.execution!=="a1") fail("plan_invalid");
    // Two shapes carry the same contract: a legacy snapshot names its plan row,
    // a run drafted onto its own spec names the spec. Exactly one must be here.
    const legacyPlanId=typeof plan.planId==="string"?plan.planId:null;
    const specId=typeof plan.specId==="string"?plan.specId:null;
    if ((legacyPlanId===null)===(specId===null)) fail("plan_invalid");
    const [run]=await tx.query<{inputHash:string;planId:string|null}>("SELECT inputHash,planId FROM AgentRun WHERE id=?",a.runId);
    if (!run || run.inputHash!==a.inputHash) fail("run_plan_changed");
    if (legacyPlanId ? run.planId!==legacyPlanId : run.planId!==null) fail("run_plan_changed");
    const rawIds=params.inputFileIds ?? [];
    if (!Array.isArray(rawIds) || rawIds.length>12 || rawIds.some(x=>typeof x!=="string" || !/^[A-Za-z0-9_-]{1,128}$/.test(x)) || new Set(rawIds).size!==rawIds.length) fail("inputs_invalid");
    const ids=rawIds as string[];
    const [project]=await tx.query<{userId:string}>("SELECT userId FROM Project WHERE id=?",a.projectId);
    if (project?.userId!==a.userId) fail("plan_owner_invalid");
    const rows=ids.length ? await tx.query<InputFile>(`SELECT f.id,f.name,f.kind,f.relPath,f.size,f.sha256 FROM ProjectFile f
      JOIN Project p ON p.id=f.projectId WHERE f.projectId=? AND p.userId=? AND f.id IN (${ids.map(()=>"?").join(",")}) ORDER BY f.id ASC`,a.projectId,a.userId,...ids) : [];
    const files=rows.map(f=>({...f,size:BigInt(integer(f.size))}));
    if (files.length!==ids.length) fail("inputs_changed:current");
    const sealed={pipelineId:String(plan.pipelineId),cpus:integer(plan.cpus),memMb:integer(plan.memMb),timeSec:integer(plan.timeSec),sampleCount:integer(plan.sampleCount)};
    if (legacyPlanId) {
      const [current]=await tx.query<InputPlan & {userId:string;status:string}>(`SELECT id,userId,projectId,status,pipelineId,paramsJson,cpus,memMb,timeSec,sampleCount
        FROM AnalysisPlan WHERE id=? AND userId=? AND projectId=?`,legacyPlanId,a.userId,a.projectId);
      // Biomni mode auto-approves in place and leaves the plan `confirmed`; the
      // frozen flow uses `locked`. Both mean "approved and immutable" here, and
      // the approval evidence/input-hash checks below still bind the exact bytes.
      if (!current || (current.status!=="locked" && current.status!=="confirmed")) fail("plan_owner_invalid");
      const inputPlan: InputPlan={id:current.id,projectId:current.projectId,pipelineId:current.pipelineId,paramsJson:current.paramsJson,
        cpus:integer(current.cpus),memMb:integer(current.memMb),timeSec:integer(current.timeSec),sampleCount:integer(current.sampleCount)};
      if (deps.hashPlanInputRecords(inputPlan,files)!==a.inputHash) fail("inputs_changed:current");
      const sealedPlan={...inputPlan,...sealed,paramsJson:JSON.stringify(params)};
      if (deps.hashPlanInputRecords(sealedPlan,files)!==a.inputHash) fail("plan_changed:sealed");
    } else {
      // A plan-less run has no second row to compare against: the sealed spec in
      // the revision must itself hash to the approved input hash.
      const spec: RunSpec={specId:specId as string,projectId:a.projectId,params,...sealed};
      if (deps.hashRunSpecRecords(spec,files)!==a.inputHash) fail("plan_changed:sealed");
    }
    if (sealed.cpus*sealed.timeSec>integer(budget.cpuSeconds) || sealed.memMb>integer(budget.memoryMb)
      || integer(budget.maxToolCalls)>toolCallBudgetCeiling()) fail("budget_invalid");
    integer(budget.maxCostFen,0);
    const events=await tx.query<{payloadJson:string}>("SELECT payloadJson FROM AgentRunEvent WHERE runId=? AND type='approval_evidence' ORDER BY seq ASC",a.runId);
    const matches=events.map(e=>parse(e.payloadJson)).filter(e=>e.revision===binding.revision);
    if (matches.length!==1) fail("evidence_missing_or_ambiguous");
    const event=matches[0], evidence=obj(event.stagedInputs);
    if (event.inputHash!==a.inputHash || event.approvedByUserId!==a.userId || evidence.schema!==1
      || evidence.runId!==a.runId || evidence.revision!==binding.revision || evidence.ownerId!==a.userId
      || evidence.projectId!==a.projectId || evidence.inputHash!==a.inputHash || !Array.isArray(evidence.inputs) || evidence.inputs.length!==ids.length) fail("evidence_binding_invalid");
    const byId=new Map(files.map(f=>[f.id,f])); let total=0;
    const inputs=ids.map((id,i)=>{
      const f=byId.get(id), e=obj((evidence.inputs as unknown[])[i]);
      if (!f || !/^[a-f0-9]{64}$/i.test(f.sha256) || f.size>BigInt(256*1024*1024)
        || e.fileId!==id || e.name!==f.name || e.sha256!==f.sha256.toLowerCase() || e.sizeBytes!==Number(f.size) || e.isolation!=="contract_only") fail("input_evidence_changed");
      total+=Number(f.size); if (total>256*1024*1024) fail("input_budget_exceeded");
      return {fileId:id,sizeBytes:Number(f.size),sha256:f.sha256.toLowerCase()};
    });
    const [modelRow]=await tx.query<ModelApproval>("SELECT runId,revisionId,revision,userId,projectId,inputHash,configVersion,configHash,policyJson,policyHash FROM AgentModelApproval WHERE runId=?",a.runId);
    if (!modelRow) fail("model_policy_missing");
    const model={...modelRow,revision:integer(modelRow.revision),configVersion:integer(modelRow.configVersion)};
    match(model,binding);
    if (sha(model.policyJson)!==model.policyHash || !/^[a-f0-9]{64}$/.test(model.configHash)) fail("model_policy_changed");
    const modelJson=parse(model.policyJson); match(modelJson,binding);
    if (modelJson.schemaVersion!==1 || modelJson.payer!=="platform" || modelJson.configVersion!==model.configVersion || modelJson.configHash!==model.configHash
      || modelJson.configNamespace!=="model-routing" || modelJson.configKey!=="a1-platform-model-policy") fail("model_policy_changed");
    deps.verifyA1ModelPolicy(model,binding);
    const planDigest=approvedRecordDigest(plan),budgetDigest=approvedRecordDigest(budget);
    const snapshot=await deps.readSnapshot(tx,a);
    if (!snapshot) fail("execution_snapshot_missing");
    match(snapshot,binding);
    if (snapshot.schema!==1 || snapshot.planDigest!==planDigest || snapshot.budgetDigest!==budgetDigest || snapshot.modelPolicyDigest!==model.policyHash
      || !/^sha256:[a-f0-9]{64}$/.test(snapshot.imageDigest) || snapshot.executionPolicyDigest!==approvedRecordDigest(parse(snapshot.executionPolicyJson))) fail("execution_snapshot_changed");
    return validateApprovedContent({schema:1,...binding,planDigest,budgetDigest,modelPolicyDigest:model.policyHash,
      executionPolicyDigest:snapshot.executionPolicyDigest,imageDigest:snapshot.imageDigest,inputs,outputs:outputs(params)} satisfies ApprovedContent);
  };
}
