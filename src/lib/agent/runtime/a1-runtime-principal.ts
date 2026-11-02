import { createHash, createPublicKey, timingSafeEqual } from "node:crypto";
import type { GrantSql } from "./a1-execution-grant-store";

export const RUNTIME_PRINCIPAL_DDL = `CREATE TABLE IF NOT EXISTS A1RuntimePrincipal (
 id TEXT NOT NULL PRIMARY KEY,
 tokenSha256 TEXT NOT NULL UNIQUE CHECK(length(tokenSha256)=64 AND tokenSha256 NOT GLOB '*[^0-9a-f]*'),
 instance TEXT NOT NULL, deploymentId TEXT NOT NULL, signerId TEXT NOT NULL, kid TEXT NOT NULL,
 outcomeKeyFingerprint TEXT NOT NULL CHECK(length(outcomeKeyFingerprint)=64 AND outcomeKeyFingerprint NOT GLOB '*[^0-9a-f]*'),
 status TEXT NOT NULL CHECK(status IN ('active','revoked'))
)`;
export const EXECUTION_TICKET_KEY_DDL = `CREATE TABLE IF NOT EXISTS A1ExecutionTicketKey (
 kid TEXT NOT NULL PRIMARY KEY, publicKeyPem TEXT NOT NULL CHECK(publicKeyPem LIKE '-----BEGIN PUBLIC KEY-----%'),
 issuer TEXT NOT NULL, audience TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','revoked')),
 notBeforeMs BIGINT NOT NULL CHECK(typeof(notBeforeMs)='integer' AND notBeforeMs BETWEEN 0 AND 9007199254740991),
 notAfterMs BIGINT NOT NULL CHECK(typeof(notAfterMs)='integer' AND notAfterMs BETWEEN 1 AND 9007199254740991 AND notAfterMs>notBeforeMs)
)`;
export type RuntimePrincipal = Readonly<{id:string;instance:string;deploymentId:string;signerId:string;kid:string;outcomeKeyFingerprint:string;status:"active"}>;
export type ActiveExecutionTicketKey = Readonly<{kid:string;publicKeyPem:string;issuer:string;audience:string;notBeforeMs:number;notAfterMs:number}>;
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/;
const HASH=/^[0-9a-f]{64}$/;
const norm=(s:string)=>s.replace(/\bIF\s+NOT\s+EXISTS\b/i,"").replace(/\s+/g," ").trim().replace(/;$/,"");
export async function assertRuntimePrincipalSchemaReady(tx:GrantSql):Promise<void>{
 for(const [name,ddl] of [["A1RuntimePrincipal",RUNTIME_PRINCIPAL_DDL],["A1ExecutionTicketKey",EXECUTION_TICKET_KEY_DDL]]){
  const shadow=await tx.query<{name:string}>("SELECT name FROM temp.sqlite_master WHERE name=? COLLATE NOCASE",name);
  if(shadow.length!==0)throw Error("runtime_principal_schema_not_ready");
  const rows=await tx.query<{sql:string}>("SELECT sql FROM main.sqlite_master WHERE type='table' AND name=?",name);
  if(rows.length!==1||!rows[0].sql||norm(rows[0].sql)!==norm(ddl))throw Error("runtime_principal_schema_not_ready");
 }
}
function principal(row:Record<string,unknown>|undefined):RuntimePrincipal{
 if(!row||row.status!=="active"||["id","instance","deploymentId","signerId","kid"].some(k=>typeof row[k]!=="string"||!ID.test(row[k] as string))
  ||typeof row.outcomeKeyFingerprint!=="string"||!HASH.test(row.outcomeKeyFingerprint))throw Error("runtime_principal_denied");
 const {id,instance,deploymentId,signerId,kid,outcomeKeyFingerprint}=row;
 return Object.freeze({id,instance,deploymentId,signerId,kid,outcomeKeyFingerprint,status:"active"}) as RuntimePrincipal;
}
/** Read only after acquiring the run write lock; id must be server-owned configuration. */
export async function readActiveRuntimePrincipal(tx:GrantSql,id:string):Promise<RuntimePrincipal>{
 await assertRuntimePrincipalSchemaReady(tx);
 if(typeof id!=="string"||!ID.test(id))throw Error("runtime_principal_denied");
 const rows=await tx.query<Record<string,unknown>>("SELECT id,instance,deploymentId,signerId,kid,outcomeKeyFingerprint,status FROM main.A1RuntimePrincipal WHERE id=?",id);
 if(rows.length!==1)throw Error("runtime_principal_denied");return principal(rows[0]);
}
/** Dedicated 32-byte random base64url bearer only; never an RPC/provider/session credential. */
export function runtimeServiceBearer(request:Request):string{
 const authorization=request.headers.get("authorization");
 if(!authorization||!/^Bearer [A-Za-z0-9_-]{43}$/.test(authorization))throw Error("runtime_principal_denied");
 const bearer=authorization.slice(7),bytes=Buffer.from(bearer,"base64url");
 if(bytes.length!==32||bytes.toString("base64url")!==bearer)throw Error("runtime_principal_denied");
 return bearer;
}
/** Current principal status is checked in the SAME writer transaction as the grant operation. */
export async function authenticateRuntimePrincipal(tx:GrantSql,bearer:string):Promise<RuntimePrincipal>{
 await assertRuntimePrincipalSchemaReady(tx);
 if(typeof bearer!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(bearer)||Buffer.from(bearer,"base64url").toString("base64url")!==bearer)throw Error("runtime_principal_denied");
 const digest=createHash("sha256").update(bearer,"ascii").digest();
 const rows=await tx.query<Record<string,unknown>>("SELECT * FROM main.A1RuntimePrincipal WHERE tokenSha256=?",digest.toString("hex"));
 if(rows.length!==1||typeof rows[0].tokenSha256!=="string"||!HASH.test(rows[0].tokenSha256)
  ||!timingSafeEqual(digest,Buffer.from(rows[0].tokenSha256,"hex")))throw Error("runtime_principal_denied");
 return principal(rows[0]);
}
/** Dedicated public registry. No private PEM, test key, URL fetch, or environment fallback. */
export async function readActiveExecutionTicketKeys(tx:GrantSql,nowMs:number):Promise<ActiveExecutionTicketKey[]>{
 await assertRuntimePrincipalSchemaReady(tx);
 if(!Number.isSafeInteger(nowMs)||nowMs<0)throw Error("runtime_ticket_registry_invalid");
 const rows=await tx.query<Record<string,unknown>>("SELECT * FROM main.A1ExecutionTicketKey WHERE status='active'");
 if(rows.length>32)throw Error("runtime_ticket_registry_invalid");
 const result:ActiveExecutionTicketKey[]=[];
 for(const row of rows){
  const start=Number(row.notBeforeMs),end=Number(row.notAfterMs);
  if(["kid","issuer","audience"].some(k=>typeof row[k]!=="string"||!ID.test(row[k] as string))||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start
   ||typeof row.publicKeyPem!=="string"||!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PUBLIC KEY-----\r?\n?$/.test(row.publicKeyPem))throw Error("runtime_ticket_registry_invalid");
  let key;try{key=createPublicKey(row.publicKeyPem);}catch{throw Error("runtime_ticket_registry_invalid");}
  if(key.type!=="public"||key.asymmetricKeyType!=="ec"||key.asymmetricKeyDetails?.namedCurve!=="prime256v1")throw Error("runtime_ticket_registry_invalid");
  if(nowMs>=start&&nowMs<end)result.push(Object.freeze({kid:row.kid as string,publicKeyPem:row.publicKeyPem,issuer:row.issuer as string,audience:row.audience as string,notBeforeMs:start,notAfterMs:end}));
 }
 return result;
}
