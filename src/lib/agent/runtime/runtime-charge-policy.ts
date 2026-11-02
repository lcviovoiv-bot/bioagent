import type {GrantSql} from "./a1-execution-grant-store";
import {closeHash} from "./runtime-close-witness";
import {assertFinancialAdmissionOpen,stableCloseJson} from "./runtime-close-obligations";
export type RuntimeChargePolicy=Readonly<{version:1;runId:string;approvalDigest:string;rateVersion:string;pipelineFen:number;fenPerCoreHour:number;modelPayer:"platform";computeMeter:"cpu_millis"}>;
/** Canonical original approval snapshot, distinct from a dispatch manifest. */
export async function runtimeChargeApprovalDigest(tx:GrantSql,runId:string):Promise<string> {
  const rows=await tx.query<Record<string,unknown>>(`SELECT r.id AS runId,r.userId,r.projectId,p.id AS revisionId,p.revision,p.planJson,p.budgetJson,p.inputHash,p.approvedByUserId,p.approvedAt
    FROM AgentRun r JOIN AgentPlanRevision p ON p.runId=r.id
    WHERE r.id=? AND p.status='approved' AND p.approvedByUserId=r.userId AND p.approvedAt IS NOT NULL`,runId);
  if(rows.length!==1)throw Error("charge_approval_snapshot_unproven");
  return closeHash("runtime-charge-approval-v1\n"+stableCloseJson(rows[0]));
}
function validate(policy:RuntimeChargePolicy):void {
  if(policy.version!==1 || policy.modelPayer!=="platform" || policy.computeMeter!=="cpu_millis" || !policy.runId || !/^[0-9a-f]{64}$/.test(policy.approvalDigest) || !policy.rateVersion || ![policy.pipelineFen,policy.fenPerCoreHour].every(n=>Number.isSafeInteger(n)&&n>=0))throw Error("charge_policy_invalid");
}
/** Called in the original approval/funding transaction, before any grant exists.
 * Caller obtains tariff and approved-content digest from server-owned config. */
export async function freezeRuntimeChargePolicy(tx:GrantSql,policy:RuntimeChargePolicy):Promise<void> {
  validate(policy);
  if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",policy.runId)!==1)throw Error("run_missing");
  await assertFinancialAdmissionOpen(tx,policy.runId);
  const eligible=await tx.query(`SELECT r.id FROM AgentRun r JOIN RuntimeExecutionProvenance p ON p.runId=r.id
    WHERE r.id=? AND r.status='approving' AND r.startedAt IS NULL AND r.billingJobId IS NULL AND r.attempt=0 AND r.workerLeaseToken IS NULL AND r.workerLeaseUntil IS NULL
    AND p.state='pristine' AND p.userId=r.userId AND p.projectId=r.projectId`,policy.runId);
  if(eligible.length!==1 || (await tx.query("SELECT runId FROM AgentExecutionGrant WHERE runId=? UNION ALL SELECT runId FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=? UNION ALL SELECT runId FROM RuntimeFundingDecision WHERE runId=?",policy.runId,policy.runId,policy.runId)).length)throw Error("charge_policy_too_late");
  if(policy.approvalDigest!==await runtimeChargeApprovalDigest(tx,policy.runId))throw Error("charge_approval_digest_mismatch");
  const json=stableCloseJson(policy);await tx.execute("INSERT INTO RuntimeChargePolicy VALUES(?,?,?)",policy.runId,json,closeHash(json));
}
export async function readRuntimeChargePolicy(tx:GrantSql,runId:string):Promise<RuntimeChargePolicy> {
  const rows=await tx.query<{policyJson:string;policyDigest:string}>("SELECT policyJson,policyDigest FROM RuntimeChargePolicy WHERE runId=?",runId);
  if(rows.length!==1 || closeHash(rows[0].policyJson)!==rows[0].policyDigest)throw Error("charge_policy_missing");
  const policy=JSON.parse(rows[0].policyJson) as RuntimeChargePolicy;validate(policy);
  if(policy.runId!==runId || stableCloseJson(policy)!==rows[0].policyJson)throw Error("charge_policy_invalid");return policy;
}
export function actualCustomerCharge(policy:RuntimeChargePolicy,cpuMillis:number,modelMicrofen:number,frozenFen:number):number {
  validate(policy);
  if(![cpuMillis,modelMicrofen,frozenFen].every(n=>Number.isSafeInteger(n)&&n>=0))throw Error("charge_meter_invalid");
  // Model spend is still audited, but is platform expense. It is not customer fen.
  const compute=(BigInt(cpuMillis)*BigInt(policy.fenPerCoreHour)+BigInt(3599999))/BigInt(3600000);
  const amount=BigInt(policy.pipelineFen)+compute;
  if(amount>BigInt(frozenFen) || amount>BigInt(Number.MAX_SAFE_INTEGER))throw Error("charge_overrun_unresolved");
  return Number(amount);
}
