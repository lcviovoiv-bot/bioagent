import { assertRunNotClosing } from "./a1-closing-seal-schema";
import { createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { Binding, GrantDatabase, GrantSql, Holder, ExecutionGrantStore } from "./a1-execution-grant-store";
import { assertExecutionOutcomeSchemaReady } from "./runtime-execution-outcome-store";
import { signExecutionTicket } from "./a1-execution-ticket";

export const DISPATCH_EPOCH_DDL = `CREATE TABLE IF NOT EXISTS A1DispatchEpoch (
 id INTEGER PRIMARY KEY CHECK(id=1),
 epoch BIGINT NOT NULL CHECK(typeof(epoch)='integer' AND epoch BETWEEN 0 AND 9007199254740991)
)`;
export const DISPATCH_EPOCH_TRIGGERS = [
 `CREATE TRIGGER IF NOT EXISTS A1DispatchEpoch_monotonic BEFORE UPDATE ON A1DispatchEpoch WHEN NEW.id<>OLD.id OR NEW.epoch<>OLD.epoch+1 BEGIN SELECT RAISE(ABORT,'epoch_must_increment'); END`,
 `CREATE TRIGGER IF NOT EXISTS A1DispatchEpoch_no_delete BEFORE DELETE ON A1DispatchEpoch BEGIN SELECT RAISE(ABORT,'epoch_no_delete'); END`,
 `CREATE TRIGGER IF NOT EXISTS A1DispatchEpoch_no_replace BEFORE INSERT ON A1DispatchEpoch WHEN EXISTS(SELECT 1 FROM A1DispatchEpoch) BEGIN SELECT RAISE(ABORT,'epoch_no_replace'); END`,
] as const;
const normalize = (s: string) => s.replace(/\bIF\s+NOT\s+EXISTS\b/i, "").replace(/\s+/g, " ").trim().replace(/;$/, "");
async function assertEpochSchema(tx: GrantSql) {
 for (const [type,name,ddl] of [["table","A1DispatchEpoch",DISPATCH_EPOCH_DDL],...DISPATCH_EPOCH_TRIGGERS.map(ddl => ["trigger",ddl.split(" ")[5],ddl])]) {
  const rows = await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",type,name);
  if (rows.length!==1 || normalize(rows[0].sql)!==normalize(ddl)) throw new Error("dispatch_epoch_schema_not_ready");
 }
}
export type DispatchPrincipal = { id:string; instance:string; deploymentId:string; signerId:string; kid:string; outcomeKeyFingerprint:string };
export type DispatchSigningKey = { kid:string; issuer:string; audience:string; publicKeyPem:string; privateKeyPem:string; notBeforeMs:number; notAfterMs:number };
export type A1DispatchEnvelope = Readonly<{ ticket:string; dispatchId:string; holder:Readonly<Holder>; requestDigest:string; approvedContentDigest:string; expiresAt:number }>;
export type DispatchAuthorityDependencies = {
 db:GrantDatabase;
 store:(db:GrantDatabase)=>ExecutionGrantStore;
 assertFunded:(tx:GrantSql,runId:string)=>Promise<void>;
 // Both dependencies are server-owned, never sourced from the execution payload.
 principal:(tx:GrantSql)=>Promise<DispatchPrincipal>;
 signingKey:(tx:GrantSql,now:number)=>Promise<DispatchSigningKey>;
 now?:()=>number;
};

/** The request digest is the existing Python-compatible computeRpcRequestDigest
 * of the FINAL effect request (including scientific wire extras). Tickets and
 * holder envelopes are transport authority and never enter those effect bytes.
 * Issuance is NOT a start: online claim remains mandatory. */
export async function prepareA1Dispatch(deps:DispatchAuthorityDependencies,b:Binding,nodeLeaseToken:string,requestDigest:string):Promise<A1DispatchEnvelope> {
 if (!/^[0-9a-f]{64}$/.test(requestDigest)) throw new Error("dispatch_request_digest_invalid");
 return deps.db.transaction(async tx => {
  if (await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",b.runId)!==1) throw new Error("run_missing");
  await assertRunNotClosing(tx,b.runId);await deps.assertFunded(tx,b.runId);
  await assertExecutionOutcomeSchemaReady(tx);
  await assertEpochSchema(tx);
  const now=(deps.now??Date.now)();
  if (!Number.isSafeInteger(now) || now<0) throw new Error("dispatch_clock_invalid");
  const principal=await deps.principal(tx), key=await deps.signingKey(tx,now);
  if (!principal.id || !principal.instance || !principal.deploymentId || !principal.signerId || !principal.kid || !/^[0-9a-f]{64}$/.test(principal.outcomeKeyFingerprint)) throw new Error("dispatch_principal_invalid");
  if (now<key.notBeforeMs || now+30_000>key.notAfterMs) throw new Error("dispatch_signing_key_window");
  const publicDer=createPublicKey(key.publicKeyPem).export({format:"der",type:"spki"});
  const privateDer=createPublicKey(createPrivateKey(key.privateKeyPem)).export({format:"der",type:"spki"});
  if (!publicDer.equals(privateDer)) throw new Error("dispatch_signing_key_mismatch");
  // Restricted wrapper deliberately reuses this lock/transaction; no nested Prisma transaction.
  const scoped:GrantDatabase={transaction:fn=>fn(tx)};
  const grant=await deps.store(scoped).issueForDispatch(b,nodeLeaseToken);
  // issueForDispatch freshly checks current Node lease/hash, status, approval,
  // canonical manifest, competing claims, financial fence and dispatch rotation.
  const manifest=JSON.parse(grant.manifestJson) as {revision:number};
  const expected={...b,revision:manifest.revision,dispatchId:grant.dispatchId,approvedContentDigest:grant.approvedContentDigest,
   requestDigest,deploymentId:principal.deploymentId,signerId:principal.signerId,kid:principal.kid,keyFingerprint:principal.outcomeKeyFingerprint,instance:principal.instance};
  const rows=await tx.query<Record<string,unknown>>("SELECT * FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=? AND revisionId=? AND dispatchId=?",b.runId,b.revisionId,grant.dispatchId);
  let holder:Holder;
  if (rows.length) {
   if (rows.length!==1) throw new Error("dispatch_binding_conflict");
   for (const [name,value] of Object.entries(expected)) if ((name==="revision"?Number(rows[0][name]):rows[0][name])!==value) throw new Error("dispatch_binding_conflict");
   holder={executionId:String(rows[0].executionId),instance:principal.instance,startNonce:String(rows[0].startNonce),epoch:Number(rows[0].epoch)};
   if (!holder.executionId || !holder.startNonce || !Number.isSafeInteger(holder.epoch) || holder.epoch<1) throw new Error("dispatch_holder_invalid");
  } else {
   if (await tx.execute("UPDATE A1DispatchEpoch SET epoch=epoch+1 WHERE id=1 AND epoch<9007199254740991")!==1) throw new Error("dispatch_epoch_unavailable");
   const counter=await tx.query<{epoch:number|bigint}>("SELECT epoch FROM A1DispatchEpoch WHERE id=1");
   const epoch=Number(counter[0]?.epoch);
   if (counter.length!==1 || !Number.isSafeInteger(epoch) || epoch<1) throw new Error("dispatch_epoch_unavailable");
   holder={executionId:randomBytes(32).toString("hex"),instance:principal.instance,startNonce:randomBytes(32).toString("hex"),epoch};
   await tx.execute(`INSERT INTO RuntimeExecutionOutcomeDispatchBinding
    (runId,revisionId,dispatchId,revision,userId,projectId,approvedContentDigest,requestDigest,deploymentId,signerId,kid,keyFingerprint,executionId,instance,startNonce,epoch)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,b.runId,b.revisionId,grant.dispatchId,manifest.revision,b.userId,b.projectId,grant.approvedContentDigest,requestDigest,
    principal.deploymentId,principal.signerId,principal.kid,principal.outcomeKeyFingerprint,holder.executionId,holder.instance,holder.startNonce,holder.epoch);
  }
  // Sign before commit: missing/wrong key or signing errors roll back issue + binding + epoch together.
  const ticket=signExecutionTicket({version:2,action:"execute",issuer:key.issuer,audience:key.audience,kid:key.kid,jti:randomBytes(32).toString("hex"),
   dispatchId:grant.dispatchId,...b,approvedContentDigest:grant.approvedContentDigest,issuedAt:now,notBefore:now,expiresAt:now+30_000},key.privateKeyPem);
  return Object.freeze({ticket,dispatchId:grant.dispatchId,holder:Object.freeze(holder),requestDigest,approvedContentDigest:grant.approvedContentDigest,expiresAt:now+30_000});
 });
}

/** Explicit server deployment config only. No PlatformConfig, payload key, generated
 * default or fixture fallback. File custody/ACL is a deployment prerequisite;
 * this module neither changes permissions nor auto-provisions keys. */
export async function prepareProductionA1Dispatch(b:Binding,nodeLeaseToken:string,requestDigest:string):Promise<A1DispatchEnvelope> {
 const principalId=process.env.BIOGENIUS_A1_RUNTIME_PRINCIPAL_ID?.trim();
 const kid=process.env.BIOGENIUS_A1_TICKET_KID?.trim();
 const path=process.env.BIOGENIUS_A1_TICKET_PRIVATE_KEY_FILE?.trim();
 if (!principalId || !kid || !path || !isAbsolute(path)) throw new Error("dispatch_authority_unconfigured");
 const stat=await lstat(path);
 if (!stat.isFile() || stat.isSymbolicLink() || stat.size>16_384) throw new Error("dispatch_key_file_invalid");
 const privateKeyPem=await readFile(path,"utf8");
 const [{prisma},{prismaGrantDatabase},{createRuntimeGrantStore,assertRuntimeGrantFunded},{readActiveRuntimePrincipal,readActiveExecutionTicketKeys}]=await Promise.all([
  import("@/lib/db"),import("./a1-execution-grant-store"),import("./a1-grant-authority"),import("./a1-runtime-principal")]);
 return prepareA1Dispatch({db:prismaGrantDatabase(prisma),store:createRuntimeGrantStore,assertFunded:assertRuntimeGrantFunded,
  principal:tx=>readActiveRuntimePrincipal(tx,principalId),
  signingKey:async(tx,now)=>{
   const keys=await readActiveExecutionTicketKeys(tx,now), key=keys.find(row=>row.kid===kid);
   if (!key) throw new Error("dispatch_signing_key_unavailable");
   return {...key,privateKeyPem};
  }},b,nodeLeaseToken,requestDigest);
}
