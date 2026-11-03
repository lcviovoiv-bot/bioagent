import type {GrantSql} from "./a1-execution-grant-store";
import {closeHash, CLOSE_FACTS} from "./runtime-close-witness";

/** Entire rows are captured: historical unknown grants and quarantined receipts
 * remain in the inventory. Settlement never rewrites that history. */
export const CLOSE_INVENTORY = [
  ["AgentPlanRevision","runId","id"],
  ["AgentExecutionGrant","runId","revisionId"],
  ["AgentModelRegistrationReceipt","runId","receiptId"],
  ["AgentModelApproval","runId","revisionId"],
  ["A1ModelRegistration","runId","dispatchId"],
  ["RuntimeExecutionOutcomeDispatchBinding","runId","dispatchId"],
  ["A1GuardianBootstrap","dispatchId","dispatchId"],
  ["A1EffectAdmission","dispatchId","operationId"],
  ["A1ExecAdmission","dispatchId","operationId"],
  ["A1StartedEffect","dispatchId","dispatchId"],
] as const;
export function stableCloseJson(value:unknown):string {
  if(typeof value==="bigint") {const n=Number(value);if(!Number.isSafeInteger(n))throw Error("close_inventory_integer_invalid");return JSON.stringify(n);}
  if(value===null || typeof value!=="object") return JSON.stringify(value);
  if(Array.isArray(value)) return `[${value.map(stableCloseJson).join(",")}]`;
  return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${stableCloseJson((value as Record<string,unknown>)[k])}`).join(",")}}`;
}
/** Versioned production adapter supplied by the model-request schema owner.
 * Must check exact schema + permanent admission triggers and return EVERY
 * admission/observation/quarantine row, not MAX(sequence) or only latest rows. */
export interface ModelCloseInventoryAdapter {
  /** Verify all current observations/quarantine against authoritative persisted
   * tokens and immutable allocation identities. Return only the allocation
   * projection: later authenticated observations must not alter this snapshot. */
  read(tx:GrantSql,runId:string):Promise<Readonly<{schemaVersion:string;allocations:unknown}>>;
  /** Reverify all append-only observations/Q and cross-match the frozen Node
   * allocation set with the independently sealed guardian set in BOTH
   * directions. Missing either source remains pending. No controller delivery
   * receipt is required for an independently proven settled provider cost. */
  validateObservations(tx:GrantSql,runId:string,sealDigest:string):Promise<void>;
}
export const unavailableModelCloseInventory:ModelCloseInventoryAdapter={async read(){throw Error("financial_close_model_inventory_adapter_unavailable");},async validateObservations(){throw Error("financial_close_model_observations_unavailable");}};
export async function closeInventory(tx:GrantSql,runId:string,model:ModelCloseInventoryAdapter=unavailableModelCloseInventory):Promise<string> {
  const inventory:Record<string,unknown>={};
  for(const [table,column,order] of CLOSE_INVENTORY) {
    const rows=await tx.query<Record<string,unknown>>(`SELECT * FROM ${table} WHERE ${column} ${column==="runId"?"= ?":"IN (SELECT dispatchId FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=? UNION SELECT dispatchId FROM AgentExecutionGrant WHERE runId=?)"} ORDER BY ${order}`,...(column==="runId"?[runId]:[runId,runId]));
    // Identity is sealed; late terminal observations are verified separately.
    if(table==="AgentModelRegistrationReceipt") inventory[table]=rows.map(({status,consumedAt,workerLeaseToken,reservedUntil,revokedAt,updatedAt,...identity})=>identity);
    else if(table==="A1ExecAdmission") inventory[table]=rows.map(({state,responseDigest,...identity})=>identity);
    else if(table==="A1EffectAdmission") inventory[table]=rows.map(({createdContainerId,...identity})=>identity);
    else if(table==="A1StartedEffect") continue;
    else inventory[table]=rows;
  }
  inventory.issuerEpoch=await tx.query("SELECT epoch FROM A1DispatchEpoch WHERE id=1");
  inventory.fundingOrigin=await tx.query("SELECT * FROM RuntimeFundingOrigin WHERE runId=?",runId);
  inventory.fundingDecision=await tx.query("SELECT * FROM RuntimeFundingDecision WHERE runId=?",runId);
  inventory.fundingEpoch=await tx.query("SELECT * FROM RuntimeFundingEpoch WHERE epochId IN (SELECT epochId FROM RuntimeFundingOrigin WHERE runId=?)",runId);
  inventory.freezeLedger=await tx.query("SELECT * FROM WalletLedger WHERE id IN (SELECT freezeLedgerId FROM RuntimeFundingDecision WHERE runId=?)",runId);
  inventory.modelRequests=await model.read(tx,runId);
  if(!(inventory.AgentPlanRevision as unknown[]).length || ["issuerEpoch","fundingOrigin","fundingDecision","fundingEpoch","freezeLedger"].some(k=>(inventory[k] as unknown[]).length!==1)) throw Error("close_inventory_missing");
  return stableCloseJson(inventory);
}
export const CLOSE_TABLES = [
  `CREATE TABLE RuntimeFinancialCloseSeal (runId TEXT PRIMARY KEY NOT NULL, sealJson TEXT NOT NULL, sealDigest TEXT NOT NULL UNIQUE) WITHOUT ROWID`,
  `CREATE TABLE RuntimeFinancialCloseOutbox (runId TEXT NOT NULL, fact TEXT NOT NULL, requestJson TEXT NOT NULL, PRIMARY KEY(runId,fact)) WITHOUT ROWID`,
  `CREATE TABLE RuntimeFinancialCloseWitness (runId TEXT NOT NULL, fact TEXT NOT NULL, token TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY(runId,fact)) WITHOUT ROWID`,
  `CREATE TABLE RuntimeFinancialCloseProof (runId TEXT PRIMARY KEY NOT NULL, proofJson TEXT NOT NULL, proofDigest TEXT NOT NULL UNIQUE) WITHOUT ROWID`,
  `CREATE TABLE RuntimeChargePolicy (runId TEXT PRIMARY KEY NOT NULL, policyJson TEXT NOT NULL, policyDigest TEXT NOT NULL UNIQUE) WITHOUT ROWID`,
  `CREATE TABLE RuntimeFinancialGrantTransition (runId TEXT NOT NULL, revisionId TEXT NOT NULL, oldJson TEXT NOT NULL, newJson TEXT NOT NULL, proofDigest TEXT NOT NULL, PRIMARY KEY(runId,revisionId)) WITHOUT ROWID`,
] as const;
export const CLOSE_IMMUTABLE_TRIGGERS = CLOSE_TABLES.flatMap(ddl=>{
  const table=ddl.split(" ")[2];
  return [
    `CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'financial_close_immutable'); END`,
    `CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'financial_close_immutable'); END`,
    `CREATE TRIGGER ${table}_no_replace BEFORE INSERT ON ${table} WHEN EXISTS(SELECT 1 FROM ${table} WHERE (runId=NEW.runId${table.endsWith("Outbox")||table.endsWith("Witness")?" AND fact=NEW.fact":table.endsWith("Transition")?" AND revisionId=NEW.revisionId":""})${table.endsWith("Seal")?" OR sealDigest=NEW.sealDigest":table.endsWith("Proof")?" OR proofDigest=NEW.proofDigest":table==="RuntimeChargePolicy"?" OR policyDigest=NEW.policyDigest":""}) BEGIN SELECT RAISE(ABORT,'financial_close_immutable'); END`,
  ];
});
/** Seal immutable inventory at SQL level, including rowid replacement bypass.
 * External reconciliation is recorded in separate witness tables. */
export const CLOSE_ADMISSION_TRIGGERS=CLOSE_INVENTORY.flatMap(([table,column,identity])=>{
  const sealed=(alias:string)=>column==="runId"?`EXISTS(SELECT 1 FROM RuntimeFinancialCloseSeal WHERE runId=${alias}.runId)`:`EXISTS(SELECT 1 FROM RuntimeFinancialCloseSeal s WHERE EXISTS(SELECT 1 FROM RuntimeExecutionOutcomeDispatchBinding b WHERE b.runId=s.runId AND b.dispatchId=${alias}.dispatchId) OR EXISTS(SELECT 1 FROM AgentExecutionGrant g WHERE g.runId=s.runId AND g.dispatchId=${alias}.dispatchId))`;
  const grantFields=["runId","revisionId","userId","projectId","approvedContentDigest","manifestJson","dispatchId","nodeLeaseHash","state","executionId","instance","startNonce","epoch","leaseUntil","cancelPending","terminalReason"];
  // Existing schema-specific immutable identity/state-machine triggers still
  // guard observation updates. This close layer only blocks allocation writes.
  if(table==="A1StartedEffect")return [];
  const observationFields:Record<string,string[]>={AgentModelRegistrationReceipt:["receiptId","runId","revisionId","policyHash","model","configVersion","receiptToken","payloadJson","issuedAt","validUntil","createdAt"],A1ExecAdmission:["dispatchId","sequence","operationId","slot","payloadDigest","containerId","daemonId","language","sourceSha256","maxRuntimeMs","admittedAtMs","deadlineMs"],A1EffectAdmission:["dispatchId","phase","operationId","payloadDigest","daemonId","containerId","admittedAtMs","deadlineMs"]};
  const transition=table==="AgentExecutionGrant"?` AND NOT (OLD.state IN ('issued','claimed','unknown') AND NEW.state='terminal' AND NEW.terminalReason='trusted_financial_close_v1' AND NEW.rowid IS OLD.rowid AND EXISTS(SELECT 1 FROM RuntimeFinancialGrantTransition t JOIN RuntimeFinancialCloseProof p ON p.runId=t.runId AND p.proofDigest=t.proofDigest WHERE t.runId=OLD.runId AND t.revisionId=OLD.revisionId AND ${grantFields.map(k=>`json_extract(t.oldJson,'$.${k}') IS OLD.${k} AND json_extract(t.newJson,'$.${k}') IS NEW.${k}`).join(" AND ")}))`:observationFields[table]?` AND NOT (NEW.rowid IS OLD.rowid AND ${observationFields[table].map(k=>`NEW.${k} IS OLD.${k}`).join(" AND ")}${table==="AgentModelRegistrationReceipt"?" AND NEW.status='revoked' AND NEW.consumedAt IS OLD.consumedAt AND NEW.workerLeaseToken IS OLD.workerLeaseToken AND NEW.reservedUntil IS OLD.reservedUntil":""})`:"";
  return [
    `CREATE TRIGGER ${table}_financial_no_insert BEFORE INSERT ON ${table} WHEN ${sealed("NEW")} OR EXISTS(SELECT 1 FROM ${table} o WHERE (o.rowid=NEW.rowid OR o.${identity}=NEW.${identity}) AND ${sealed("o")}) BEGIN SELECT RAISE(ABORT,'financial_admission_sealed'); END`,
    `CREATE TRIGGER ${table}_financial_no_update BEFORE UPDATE ON ${table} WHEN (${sealed("OLD")} OR ${sealed("NEW")} OR NEW.rowid IS NOT OLD.rowid OR EXISTS(SELECT 1 FROM ${table} o WHERE o.rowid<>OLD.rowid AND o.${identity}=NEW.${identity} AND ${sealed("o")}))${transition} BEGIN SELECT RAISE(ABORT,'financial_admission_sealed'); END`,
    `CREATE TRIGGER ${table}_financial_no_delete BEFORE DELETE ON ${table} WHEN ${sealed("OLD")} BEGIN SELECT RAISE(ABORT,'financial_admission_sealed'); END`,
  ];
});
export const CLOSE_EVIDENCE_TRIGGERS=[
 `CREATE TRIGGER FinancialCloseEvidence_no_update BEFORE UPDATE ON RuntimeBillingCloseEvidence WHEN EXISTS(SELECT 1 FROM RuntimeFinancialCloseSeal WHERE runId=OLD.runId OR runId=NEW.runId) BEGIN SELECT RAISE(ABORT,'financial_close_immutable'); END`,
 `CREATE TRIGGER FinancialCloseEvidence_no_delete BEFORE DELETE ON RuntimeBillingCloseEvidence WHEN EXISTS(SELECT 1 FROM RuntimeFinancialCloseSeal WHERE runId=OLD.runId) BEGIN SELECT RAISE(ABORT,'financial_close_immutable'); END`,
 `CREATE TRIGGER FinancialCloseEvidence_no_replace BEFORE INSERT ON RuntimeBillingCloseEvidence WHEN EXISTS(SELECT 1 FROM RuntimeBillingCloseEvidence e JOIN RuntimeFinancialCloseSeal s ON s.runId=e.runId WHERE e.runId=NEW.runId OR e.jobId=NEW.jobId OR e.billId=NEW.billId OR e.rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'financial_close_immutable'); END`,
];
export const FINANCIAL_CLOSE_DDL=[...CLOSE_TABLES,...CLOSE_IMMUTABLE_TRIGGERS,...CLOSE_ADMISSION_TRIGGERS,...CLOSE_EVIDENCE_TRIGGERS];
const normalize=(s:string)=>s.replace(/\s+/g," ").trim().replace(/;$/,"");
export async function assertFinancialCloseSchema(tx:GrantSql):Promise<void> {
  for(const ddl of FINANCIAL_CLOSE_DDL){const [,kind,name]=ddl.split(" ");const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",kind.toLowerCase(),name);if(rows.length!==1 || normalize(rows[0].sql)!==normalize(ddl))throw Error("financial_close_schema_not_ready");}
  for(const ddl of CLOSE_TABLES){const table=ddl.split(" ")[2];const indexes=await tx.query<{unique:number;origin:string}>(`PRAGMA index_list(${table})`);if(indexes.some(i=>Number(i.unique)===1 && i.origin==="c"))throw Error("financial_close_extra_unique_index");}
}
export async function assertFinancialAdmissionOpen(tx:GrantSql,runId:string):Promise<void> {
  if((await tx.query("SELECT runId FROM RuntimeFinancialCloseSeal WHERE runId=?",runId)).length)throw Error("financial_admission_sealed");
}
export async function enqueueCloseObligations(tx:GrantSql,runId:string,sealJson:string):Promise<string> {
  const digest=closeHash(sealJson);
  await tx.execute("INSERT INTO RuntimeFinancialCloseSeal VALUES(?,?,?)",runId,sealJson,digest);
  for(const fact of CLOSE_FACTS) await tx.execute("INSERT INTO RuntimeFinancialCloseOutbox VALUES(?,?,?)",runId,fact,stableCloseJson({runId,sealDigest:digest,fact}));
  return digest;
}
