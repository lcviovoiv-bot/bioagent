import type { GrantSql } from "./a1-execution-grant-store";
import { readRuntimeOutcomeRegistry } from "./a1-runtime-outcome-registry";
export const MODEL_PRODUCER_POLICY_DDL = `CREATE TABLE A1ModelEvidenceProducerPolicy (
 dispatchId TEXT NOT NULL PRIMARY KEY,
 principalId TEXT NOT NULL,
 runId TEXT NOT NULL,
 revisionId TEXT NOT NULL,
 userId TEXT NOT NULL,
 projectId TEXT NOT NULL,
 guardianGeneration TEXT NOT NULL,
 journalInstanceId TEXT NOT NULL,
 storageGeneration TEXT NOT NULL,
 ledgerSchemaId TEXT NOT NULL,
 ledgerInstanceId TEXT NOT NULL,
 kid TEXT NOT NULL,
 deploymentId TEXT NOT NULL,
 signerId TEXT NOT NULL,
 bindingDigest TEXT NOT NULL CHECK(length(bindingDigest)=64 AND bindingDigest NOT GLOB '*[^0-9a-f]*'),
 registrationDigest TEXT NOT NULL CHECK(length(registrationDigest)=64 AND registrationDigest NOT GLOB '*[^0-9a-f]*'),
 spkiSha256 TEXT NOT NULL CHECK(length(spkiSha256)=64 AND spkiSha256 NOT GLOB '*[^0-9a-f]*'),
 contractHash TEXT NOT NULL CHECK(length(contractHash)=64 AND contractHash NOT GLOB '*[^0-9a-f]*'),
 journalSupplementHash TEXT NOT NULL CHECK(length(journalSupplementHash)=64 AND journalSupplementHash NOT GLOB '*[^0-9a-f]*'),
 releaseManifestHash TEXT NOT NULL CHECK(length(releaseManifestHash)=64 AND releaseManifestHash NOT GLOB '*[^0-9a-f]*'),
 protocol TEXT NOT NULL CHECK(protocol='a1-model-evidence-v1'),
 evidenceSchema INTEGER NOT NULL CHECK(typeof(evidenceSchema)='integer' AND evidenceSchema=1),
 status TEXT NOT NULL CHECK(status IN ('active','revoked','disabled'))
)`;
export const MODEL_PRODUCER_POLICY_TRIGGERS = [
  "CREATE TRIGGER A1ModelEvidenceProducerPolicy_no_replace BEFORE INSERT ON A1ModelEvidenceProducerPolicy WHEN EXISTS (SELECT 1 FROM A1ModelEvidenceProducerPolicy WHERE dispatchId=NEW.dispatchId OR rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'model_producer_policy_no_replace'); END",
  "CREATE TRIGGER A1ModelEvidenceProducerPolicy_immutable BEFORE UPDATE ON A1ModelEvidenceProducerPolicy WHEN NEW.rowid IS NOT OLD.rowid OR NEW.dispatchId IS NOT OLD.dispatchId OR NEW.principalId IS NOT OLD.principalId OR NEW.runId IS NOT OLD.runId OR NEW.revisionId IS NOT OLD.revisionId OR NEW.userId IS NOT OLD.userId OR NEW.projectId IS NOT OLD.projectId OR NEW.guardianGeneration IS NOT OLD.guardianGeneration OR NEW.journalInstanceId IS NOT OLD.journalInstanceId OR NEW.storageGeneration IS NOT OLD.storageGeneration OR NEW.ledgerSchemaId IS NOT OLD.ledgerSchemaId OR NEW.ledgerInstanceId IS NOT OLD.ledgerInstanceId OR NEW.kid IS NOT OLD.kid OR NEW.deploymentId IS NOT OLD.deploymentId OR NEW.signerId IS NOT OLD.signerId OR NEW.bindingDigest IS NOT OLD.bindingDigest OR NEW.registrationDigest IS NOT OLD.registrationDigest OR NEW.spkiSha256 IS NOT OLD.spkiSha256 OR NEW.contractHash IS NOT OLD.contractHash OR NEW.journalSupplementHash IS NOT OLD.journalSupplementHash OR NEW.releaseManifestHash IS NOT OLD.releaseManifestHash OR NEW.protocol IS NOT OLD.protocol OR NEW.evidenceSchema IS NOT OLD.evidenceSchema BEGIN SELECT RAISE(ABORT,'model_producer_policy_immutable'); END",
  "CREATE TRIGGER A1ModelEvidenceProducerPolicy_status BEFORE UPDATE ON A1ModelEvidenceProducerPolicy WHEN NEW.status IS NOT OLD.status AND NOT (OLD.status='active' AND NEW.status IN ('revoked','disabled')) BEGIN SELECT RAISE(ABORT,'model_producer_policy_status'); END",
  "CREATE TRIGGER A1ModelEvidenceProducerPolicy_no_delete BEFORE DELETE ON A1ModelEvidenceProducerPolicy BEGIN SELECT RAISE(ABORT,'model_producer_policy_no_delete'); END"
] as const;
export const MODEL_PRODUCER_CONTRACT_HASH = "af0e7f329fb1b9d5d6df554c75e88fa35eeb5355517dd59775b68a556a9a3c29";
export const MODEL_PRODUCER_JOURNAL_SUPPLEMENT_HASH = "e401743fb8b02bb2925c2baae6af4c92dc38196f2948808f98fe691ebcc0c5c6";
const validId=(v:unknown):v is string=>typeof v==="string" && v.length>0 && v.length<=256 && !/[\u0000-\u001f\u007f]/.test(v);
const HASH=/^[0-9a-f]{64}$/;
const norm=(s:string)=>s.replace(/\s+/g," ").trim().replace(/;$/,"");
function denied():never {throw Error("model_producer_policy_denied");}
export type ModelProducerIdentity=Readonly<{
 dispatchId:string;
 principalId:string;
 runId:string;
 revisionId:string;
 userId:string;
 projectId:string;
 guardianGeneration:string;
 journalInstanceId:string;
 storageGeneration:string;
 ledgerSchemaId:string;
 ledgerInstanceId:string;
 kid:string;
 deploymentId:string;
 signerId:string;
 bindingDigest:string;
 registrationDigest:string;
 spkiSha256:string;
 releaseManifestHash:string;
 nowMs:number;
}>;
export type ModelProducerPolicy=Readonly<Omit<ModelProducerIdentity,"nowMs"> & {contractHash:string;journalSupplementHash:string;protocol:"a1-model-evidence-v1";evidenceSchema:1;status:"active"}>;
export async function assertModelProducerPolicySchemaReady(tx:GrantSql):Promise<void>{
 const shadows=await tx.query<{name:string}>("SELECT name FROM temp.sqlite_master WHERE lower(name)=lower('A1ModelEvidenceProducerPolicy') OR lower(tbl_name)=lower('A1ModelEvidenceProducerPolicy')");if(shadows.length)return denied();
 const tables=await tx.query<{sql:string}>("SELECT sql FROM main.sqlite_master WHERE type='table' AND name='A1ModelEvidenceProducerPolicy'");if(tables.length!==1||typeof tables[0].sql!=="string"||norm(tables[0].sql)!==norm(MODEL_PRODUCER_POLICY_DDL))return denied();
 const triggers=await tx.query<{sql:string}>("SELECT sql FROM main.sqlite_master WHERE type='trigger' AND lower(tbl_name)=lower('A1ModelEvidenceProducerPolicy')");if(triggers.length!==MODEL_PRODUCER_POLICY_TRIGGERS.length||triggers.some(t=>typeof t.sql!=="string"||!MODEL_PRODUCER_POLICY_TRIGGERS.some(s=>norm(s)===norm(t.sql))))return denied();
 const indexes=await tx.query<{name:string;unique:number|bigint;origin:string;partial:number|bigint}>("PRAGMA main.index_list('A1ModelEvidenceProducerPolicy')");const unique=indexes.filter(i=>Number(i.unique)===1);if(unique.length!==1||unique[0].name!=="sqlite_autoindex_A1ModelEvidenceProducerPolicy_1"||unique[0].origin!=="pk"||Number(unique[0].partial)!==0)return denied();
 const columns=await tx.query<{name:string;coll:string;key:number|bigint;desc:number|bigint}>("PRAGMA main.index_xinfo('sqlite_autoindex_A1ModelEvidenceProducerPolicy_1')");const keys=columns.filter(c=>Number(c.key)===1);if(keys.length!==1||keys[0].name!=="dispatchId"||keys[0].coll!=="BINARY"||Number(keys[0].desc)!==0)return denied();
}
/** Internal only, in the same writer transaction after the run lock. Pins must
 * derive from DB authority, verified first allocation and operator-owned release
 * approval, never HTTP or proof claims. Re-read at final admission; sample the
 * clock again after SQL awaits. A release hash is a policy declaration, not
 * process/key custody or runtime binary attestation. An ordinary valid outcome
 * key does not confer producer authority. */
export async function readModelProducerPolicy(tx:GrantSql,pin:ModelProducerIdentity):Promise<ModelProducerPolicy>{
 if(!pin||!Number.isSafeInteger(pin.nowMs)||pin.nowMs<0)return denied();
 const idFields=["dispatchId","principalId","runId","revisionId","userId","projectId","guardianGeneration","journalInstanceId","storageGeneration","ledgerSchemaId","ledgerInstanceId","kid","deploymentId","signerId"] as const;
 const hashFields=["bindingDigest","registrationDigest","spkiSha256","releaseManifestHash"] as const;
 if(idFields.some(k=>!validId(pin[k]))||hashFields.some(k=>typeof pin[k]!=="string"||!HASH.test(pin[k]))||[pin.guardianGeneration,pin.storageGeneration,pin.journalInstanceId,pin.ledgerInstanceId].some(v=>!HASH.test(v))||pin.ledgerSchemaId!=="model-ledger-guardian-v1")return denied();
 await assertModelProducerPolicySchemaReady(tx);
 const principals=await tx.query<Record<string,unknown>>("SELECT id,status,kid,deploymentId,signerId,outcomeKeyFingerprint FROM main.A1RuntimePrincipal WHERE id=?",pin.principalId);
 if(principals.length!==1||principals[0].status!=="active"||principals[0].kid!==pin.kid||principals[0].deploymentId!==pin.deploymentId||principals[0].signerId!==pin.signerId||principals[0].outcomeKeyFingerprint!==pin.spkiSha256)return denied();
 const grants=await tx.query<Record<string,unknown>>("SELECT dispatchId,runId,revisionId,userId,projectId FROM main.AgentExecutionGrant WHERE dispatchId=?",pin.dispatchId);
 if(grants.length!==1||["dispatchId","runId","revisionId","userId","projectId"].some(k=>grants[0][k]!==pin[k as keyof ModelProducerIdentity]))return denied();
 const registrations=await tx.query<Record<string,unknown>>("SELECT dispatchId,runId,revisionId,bindingDigest,registrationDigest,ledgerInstanceId,deploymentId FROM main.A1ModelRegistration WHERE dispatchId=?",pin.dispatchId);
 if(registrations.length!==1||["dispatchId","runId","revisionId","bindingDigest","registrationDigest","ledgerInstanceId","deploymentId"].some(k=>registrations[0][k]!==pin[k as keyof ModelProducerIdentity]))return denied();
 await readRuntimeOutcomeRegistry(tx,{purpose:"model_admission",nowMs:pin.nowMs,principal:{kid:pin.kid,deploymentId:pin.deploymentId,signerId:pin.signerId,outcomeKeyFingerprint:pin.spkiSha256}});
 const rows=await tx.query<Record<string,unknown>>("SELECT * FROM main.A1ModelEvidenceProducerPolicy WHERE dispatchId=?",pin.dispatchId);if(rows.length!==1)return denied();const row=rows[0];
 if(idFields.some(k=>row[k]!==pin[k])||hashFields.some(k=>row[k]!==pin[k])||row.contractHash!==MODEL_PRODUCER_CONTRACT_HASH||row.journalSupplementHash!==MODEL_PRODUCER_JOURNAL_SUPPLEMENT_HASH||row.protocol!=="a1-model-evidence-v1"||Number(row.evidenceSchema)!==1||row.status!=="active")return denied();
 return Object.freeze({...Object.fromEntries([...idFields,...hashFields].map(k=>[k,pin[k]])),contractHash:MODEL_PRODUCER_CONTRACT_HASH,journalSupplementHash:MODEL_PRODUCER_JOURNAL_SUPPLEMENT_HASH,protocol:"a1-model-evidence-v1",evidenceSchema:1,status:"active"}) as ModelProducerPolicy;
}
