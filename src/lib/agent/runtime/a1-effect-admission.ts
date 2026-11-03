import { assertDispatchNotClosing } from "./a1-closing-seal-schema";
import { assertGuardianBootstrapSchema, type GuardianGeneration } from "./a1-guardian-bootstrap";
import type { GrantSql, Holder } from "./a1-execution-grant-store";

export const EFFECT_ADMISSION_DDL = `CREATE TABLE A1EffectAdmission (
 dispatchId TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('docker_create','docker_start')),
 operationId TEXT NOT NULL UNIQUE, payloadDigest TEXT NOT NULL, daemonId TEXT NOT NULL,
 containerId TEXT, createdContainerId TEXT,
 admittedAtMs BIGINT NOT NULL, deadlineMs BIGINT NOT NULL,
 PRIMARY KEY(dispatchId,phase),
 CHECK((phase='docker_create' AND containerId IS NULL) OR (phase='docker_start' AND length(containerId)=64))
)`;
export const EFFECT_ADMISSION_TRIGGERS = [
 `CREATE TRIGGER A1EffectAdmission_immutable BEFORE UPDATE ON A1EffectAdmission WHEN NEW.dispatchId IS NOT OLD.dispatchId OR NEW.phase IS NOT OLD.phase OR NEW.operationId IS NOT OLD.operationId OR NEW.payloadDigest IS NOT OLD.payloadDigest OR NEW.daemonId IS NOT OLD.daemonId OR NEW.containerId IS NOT OLD.containerId OR NEW.admittedAtMs IS NOT OLD.admittedAtMs OR NEW.deadlineMs IS NOT OLD.deadlineMs OR OLD.createdContainerId IS NOT NULL OR OLD.phase<>'docker_create' OR NEW.createdContainerId IS NULL OR length(NEW.createdContainerId)<>64 OR NEW.createdContainerId GLOB '*[^0-9a-f]*' BEGIN SELECT RAISE(ABORT,'effect_admission_immutable'); END`,
 `CREATE TRIGGER A1EffectAdmission_no_delete BEFORE DELETE ON A1EffectAdmission BEGIN SELECT RAISE(ABORT,'effect_admission_immutable'); END`,
 `CREATE TRIGGER A1EffectAdmission_no_replace BEFORE INSERT ON A1EffectAdmission WHEN EXISTS(SELECT 1 FROM A1EffectAdmission WHERE (dispatchId=NEW.dispatchId AND phase=NEW.phase) OR operationId=NEW.operationId) BEGIN SELECT RAISE(ABORT,'effect_admission_immutable'); END`,
] as const;
export type DockerCommand = {operationId:string;phase:"docker_create"|"docker_start";payloadDigest:string;containerId:string|null;daemonId:string};
type Context = Holder & GuardianGeneration & {dispatchId:string;requestDigest:string;leaseUntil:number;now:number};
const normalize=(s:string)=>s.replace(/\bIF\s+NOT\s+EXISTS\b/gi,"").replace(/\s+/g," ").trim().replace(/;$/,"");
async function requireBinding(tx:GrantSql,c:Context,observation=false) {
 await assertGuardianBootstrapSchema(tx);
 const schema=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type='table' AND name='A1EffectAdmission'");
 if(schema.length!==1||normalize(schema[0].sql)!==normalize(EFFECT_ADMISSION_DDL))throw Error("effect_admission_schema_not_ready");
 for(const sql of EFFECT_ADMISSION_TRIGGERS){
  const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?",sql.split(" ")[2]);
  if(rows.length!==1||normalize(rows[0].sql)!==normalize(sql))throw Error("effect_admission_schema_not_ready");
 }
 const rows=await tx.query<Record<string,unknown>>("SELECT * FROM A1GuardianBootstrap WHERE dispatchId=?",c.dispatchId);
 if(rows.length!==1)throw Error("guardian_bootstrap_missing");
 for(const key of ["executionId","instance","startNonce","guardianGeneration","storageGeneration","requestDigest"] as const)if(rows[0][key]!==c[key])throw Error("guardian_generation_mismatch");
 if(Number(rows[0].epoch)!==c.epoch||!Number.isSafeInteger(c.now)||(!observation&&(!Number.isSafeInteger(c.leaseUntil)||c.leaseUntil<=c.now)))throw Error("guardian_lease_expired");
}
function commandValid(command:DockerCommand) {
 const sha=/^[a-f0-9]{64}$/;
 if(!sha.test(command.operationId)||!sha.test(command.payloadDigest)||!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/.test(command.daemonId)
  ||!(command.phase==="docker_create"?command.containerId===null:command.phase==="docker_start"&&typeof command.containerId==="string"&&sha.test(command.containerId)))throw Error("effect_command_invalid");
}
/** Caller holds the run writer lock and has just authenticated/funded/validated live holder authority.
 * A returned admission is a short, generation-bound opportunity for the guardian's final fence,
 * never proof of sending or a reusable bearer permit. */
export async function admitDockerEffect(tx:GrantSql,c:Context,command:DockerCommand) {
 commandValid(command);await requireBinding(tx,c);await assertDispatchNotClosing(tx,c.dispatchId);
 const rows=await tx.query<Record<string,unknown>>("SELECT * FROM A1EffectAdmission WHERE dispatchId=? AND phase=?",c.dispatchId,command.phase);
 if(rows.length) {
  if(rows.length!==1||Object.entries(command).some(([key,value])=>rows[0][key]!==value))throw Error("effect_slot_conflict");
  return {schema:1,action:"reconcile",dispatchId:c.dispatchId,guardianGeneration:c.guardianGeneration,storageGeneration:c.storageGeneration,...command,slot:"container:0",serverNowMs:c.now,deadlineMs:Number(rows[0].deadlineMs)};
 }
 if(command.phase==="docker_start"){
  const created=await tx.query<{createdContainerId:string|null;daemonId:string}>("SELECT createdContainerId,daemonId FROM A1EffectAdmission WHERE dispatchId=? AND phase='docker_create'",c.dispatchId);
  if(created.length!==1||created[0].createdContainerId!==command.containerId||created[0].daemonId!==command.daemonId)throw Error("effect_create_unconfirmed");
 }
 const deadlineMs=Math.min(c.leaseUntil,c.now+2000);
 await tx.execute("INSERT INTO A1EffectAdmission VALUES(?,?,?,?,?,?,NULL,?,?)",c.dispatchId,command.phase,command.operationId,command.payloadDigest,command.daemonId,command.containerId,c.now,deadlineMs);
 return {schema:1,action:"admit",dispatchId:c.dispatchId,guardianGeneration:c.guardianGeneration,storageGeneration:c.storageGeneration,...command,slot:"container:0",serverNowMs:c.now,deadlineMs};
}
/** Trusted guardian observation unlocks only this holder's exact start slot. Not cleanup/usage evidence. */
export async function recordCreatedEffect(tx:GrantSql,c:Context,command:DockerCommand) {
 await requireBinding(tx,c,true);
 if(command.phase!=="docker_create"||typeof command.containerId!=="string"||!/^[a-f0-9]{64}$/.test(command.containerId))throw Error("effect_observation_invalid");
 commandValid({...command,containerId:null});
 const rows=await tx.query<Record<string,unknown>>("SELECT * FROM A1EffectAdmission WHERE dispatchId=? AND phase='docker_create'",c.dispatchId);
 if(rows.length!==1||["operationId","payloadDigest","daemonId"].some(key=>rows[0][key]!==command[key as keyof DockerCommand])
  ||(rows[0].createdContainerId!==null&&rows[0].createdContainerId!==command.containerId))throw Error("effect_observation_conflict");
 await tx.execute("UPDATE A1EffectAdmission SET createdContainerId=? WHERE dispatchId=? AND phase='docker_create' AND createdContainerId IS NULL",command.containerId,c.dispatchId);
 return {schema:1,action:"recorded",dispatchId:c.dispatchId,operationId:command.operationId,observation:"created",containerId:command.containerId};
}

export const STARTED_EFFECT_DDL = `CREATE TABLE A1StartedEffect (
 dispatchId TEXT NOT NULL PRIMARY KEY, operationId TEXT NOT NULL UNIQUE,
 containerId TEXT NOT NULL, daemonId TEXT NOT NULL, payloadDigest TEXT NOT NULL,
 observedAtMs BIGINT NOT NULL
)`;
export const STARTED_EFFECT_TRIGGERS = [
 `CREATE TRIGGER A1StartedEffect_no_update BEFORE UPDATE ON A1StartedEffect BEGIN SELECT RAISE(ABORT,'started_effect_immutable'); END`,
 `CREATE TRIGGER A1StartedEffect_no_delete BEFORE DELETE ON A1StartedEffect BEGIN SELECT RAISE(ABORT,'started_effect_immutable'); END`,
 `CREATE TRIGGER A1StartedEffect_no_replace BEFORE INSERT ON A1StartedEffect WHEN EXISTS(SELECT 1 FROM A1StartedEffect WHERE dispatchId=NEW.dispatchId OR operationId=NEW.operationId) BEGIN SELECT RAISE(ABORT,'started_effect_immutable'); END`,
] as const;
/** Authenticated guardian observation opens the exec DAG only, never settlement. */
export async function recordStartedEffect(tx:GrantSql,c:Context,command:DockerCommand) {
 commandValid(command);await requireBinding(tx,c,true);
 if(command.phase!=="docker_start")throw Error("effect_observation_invalid");
 for(const [type,name,sql] of [["table","A1StartedEffect",STARTED_EFFECT_DDL],...STARTED_EFFECT_TRIGGERS.map(sql=>["trigger",sql.split(" ")[2],sql])]){
  const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",type,name);
  if(rows.length!==1||normalize(rows[0].sql)!==normalize(sql))throw Error("started_effect_schema_not_ready");
 }
 const prior=await tx.query<Record<string,unknown>>("SELECT * FROM A1EffectAdmission WHERE dispatchId=? AND phase='docker_start'",c.dispatchId);
 if(prior.length!==1||Object.entries(command).some(([key,value])=>prior[0][key]!==value))throw Error("effect_start_unconfirmed");
 const rows=await tx.query<Record<string,unknown>>("SELECT * FROM A1StartedEffect WHERE dispatchId=?",c.dispatchId);
 if(rows.length){
  if(rows.length!==1||["operationId","containerId","daemonId","payloadDigest"].some(key=>rows[0][key]!==command[key as keyof DockerCommand]))throw Error("effect_observation_conflict");
 }else await tx.execute("INSERT INTO A1StartedEffect VALUES(?,?,?,?,?,?)",c.dispatchId,command.operationId,command.containerId,command.daemonId,command.payloadDigest,c.now);
 return {schema:1,action:"recorded",dispatchId:c.dispatchId,operationId:command.operationId,observation:"started",containerId:command.containerId};
}

export { requireBinding as assertEffectContextBinding };
export type EffectContext = Context;
