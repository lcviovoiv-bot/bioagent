import { assertDispatchNotClosing } from "./a1-closing-seal-schema";
import type { GrantSql, Holder } from "./a1-execution-grant-store";
import { approvedContentDigest, approvedContentJson, validateApprovedContent } from "./a1-approved-content";
import { readFrozenExecutionPolicySnapshot } from "./a1-execution-policy-snapshot";

export const GUARDIAN_BOOTSTRAP_DDL = `CREATE TABLE A1GuardianBootstrap (
 dispatchId TEXT PRIMARY KEY NOT NULL,
 guardianGeneration TEXT NOT NULL CHECK(length(guardianGeneration)=64 AND guardianGeneration NOT GLOB '*[^0-9a-f]*'),
 storageGeneration TEXT NOT NULL UNIQUE CHECK(length(storageGeneration)=64 AND storageGeneration NOT GLOB '*[^0-9a-f]*'),
 executionId TEXT NOT NULL, instance TEXT NOT NULL, startNonce TEXT NOT NULL,
 epoch BIGINT NOT NULL CHECK(typeof(epoch)='integer' AND epoch BETWEEN 1 AND 9007199254740991),
 requestDigest TEXT NOT NULL,
 createdAtMs BIGINT NOT NULL CHECK(typeof(createdAtMs)='integer' AND createdAtMs BETWEEN 0 AND 9007199254740991)
)`;
export const GUARDIAN_BOOTSTRAP_TRIGGERS = [
 `CREATE TRIGGER A1GuardianBootstrap_no_update BEFORE UPDATE ON A1GuardianBootstrap BEGIN SELECT RAISE(ABORT,'guardian_binding_immutable'); END`,
 `CREATE TRIGGER A1GuardianBootstrap_no_delete BEFORE DELETE ON A1GuardianBootstrap BEGIN SELECT RAISE(ABORT,'guardian_binding_immutable'); END`,
 `CREATE TRIGGER A1GuardianBootstrap_no_replace BEFORE INSERT ON A1GuardianBootstrap WHEN EXISTS(SELECT 1 FROM A1GuardianBootstrap WHERE dispatchId=NEW.dispatchId OR storageGeneration=NEW.storageGeneration) BEGIN SELECT RAISE(ABORT,'guardian_binding_immutable'); END`,
] as const;
const normalize = (s:string) => s.replace(/\bIF\s+NOT\s+EXISTS\b/gi, "").replace(/\s+/g," ").trim().replace(/;$/, "");
export async function assertGuardianBootstrapSchema(tx:GrantSql):Promise<void> {
 for (const [type,name,sql] of [["table","A1GuardianBootstrap",GUARDIAN_BOOTSTRAP_DDL],...GUARDIAN_BOOTSTRAP_TRIGGERS.map(sql=>["trigger",sql.split(" ")[2],sql])]) {
  const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",type,name);
  if(rows.length!==1 || normalize(rows[0].sql)!==normalize(sql))throw Error("guardian_bootstrap_schema_not_ready");
 }
}
export type GuardianGeneration = {guardianGeneration:string;storageGeneration:string};
/** Called only after authenticated current holder validation, under the same run writer lock. */
export async function bindGuardianBootstrap(tx:GrantSql, dispatchId:string, holder:Holder, generation:GuardianGeneration, requestDigest:string, firstStart:boolean, now:number) {
 await assertGuardianBootstrapSchema(tx);await assertDispatchNotClosing(tx,dispatchId);
 const expected={...holder,...generation,requestDigest};
 const rows=await tx.query<Record<string,unknown>>("SELECT * FROM A1GuardianBootstrap WHERE dispatchId=?",dispatchId);
 if(rows.length) {
  if(rows.length!==1 || firstStart || Object.entries(expected).some(([key,value])=>(key==="epoch"?Number(rows[0][key]):rows[0][key])!==value))throw Error("guardian_bootstrap_conflict");
  return;
 }
 // A claimed grant without its original durable binding is not a fresh start.
 if(!firstStart)throw Error("guardian_bootstrap_missing");
 await tx.execute("INSERT INTO A1GuardianBootstrap VALUES(?,?,?,?,?,?,?,?,?)",dispatchId,generation.guardianGeneration,generation.storageGeneration,holder.executionId,holder.instance,holder.startNonce,holder.epoch,requestDigest,now);
}

export async function guardianProjection(tx:GrantSql, args:{dispatchId:string;holder:Holder;generation:GuardianGeneration;manifestJson:string;approvedContentDigest:string;requestDigest:string;leaseUntil:number;now:number;principal:{instance:string;deploymentId:string;signerId:string;kid:string;outcomeKeyFingerprint:string}}) {
 const manifest=validateApprovedContent(JSON.parse(args.manifestJson));
 if(approvedContentJson(manifest)!==args.manifestJson || approvedContentDigest(manifest)!==args.approvedContentDigest)throw Error("guardian_manifest_mismatch");
 const rows=await tx.query<{planJson:string;budgetJson:string}>("SELECT planJson,budgetJson FROM AgentPlanRevision WHERE id=? AND runId=?",manifest.revisionId,manifest.runId);
 if(rows.length!==1)throw Error("guardian_approval_missing");
 const snapshot=await readFrozenExecutionPolicySnapshot(tx,{...manifest,...rows[0]});
 if(snapshot.executionPolicyDigest!==manifest.executionPolicyDigest || snapshot.planDigest!==manifest.planDigest || snapshot.budgetDigest!==manifest.budgetDigest)throw Error("guardian_policy_mismatch");
 const policy=JSON.parse(snapshot.executionPolicyJson), budget=JSON.parse(snapshot.approvedBudgetJson);
 // Claim samples its own clock after the service's earlier ticket-validation
 // timestamp. Sample again only after projection reads: never extend the grant
 // or represent elapsed validation time as extra guardian lease duration.
 const serverNowMs=Date.now(), leaseDurationMs=args.leaseUntil-serverNowMs;
 if(!Number.isSafeInteger(serverNowMs)||serverNowMs<0||!Number.isSafeInteger(args.leaseUntil)
    ||!Number.isSafeInteger(leaseDurationMs)||leaseDurationMs<=0||leaseDurationMs>30_000)throw Error("guardian_projection_lease_invalid");
 return {schema:1,runId:manifest.runId,revisionId:manifest.revisionId,revision:manifest.revision,userId:manifest.userId,projectId:manifest.projectId,
  dispatchId:args.dispatchId,...args.holder,...args.generation,approvedContentDigest:args.approvedContentDigest,requestDigest:args.requestDigest,
  manifestJson:args.manifestJson,executionPolicyJson:snapshot.executionPolicyJson,executionPolicyDigest:snapshot.executionPolicyDigest,
  approvedPlanJson:snapshot.approvedPlanJson,approvedBudgetJson:snapshot.approvedBudgetJson,
  executionCaps:{image:policy.policy.image,resources:policy.policy.resources,outputLimits:policy.outputLimits,maxToolCalls:budget.maxToolCalls,maxCostFen:budget.maxCostFen},
  principal:{instance:args.principal.instance,deploymentId:args.principal.deploymentId,signerId:args.principal.signerId,outcomeKid:args.principal.kid,outcomeKeyFingerprint:args.principal.outcomeKeyFingerprint},
  serverNowMs,leaseUntil:args.leaseUntil,leaseDurationMs};
}
