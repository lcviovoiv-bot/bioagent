import { createHash, createPublicKey } from "node:crypto";
import type { GrantSql } from "./a1-execution-grant-store";
import type { ExecutionOutcomeKeyRegistry } from "./a1-execution-outcome-receipt";

export const RUNTIME_OUTCOME_KEY_DDL = `CREATE TABLE IF NOT EXISTS A1RuntimeOutcomeKey (
 kid TEXT NOT NULL PRIMARY KEY, deploymentId TEXT NOT NULL, signerId TEXT NOT NULL,
 publicKeyPem TEXT NOT NULL, spkiSha256 TEXT NOT NULL UNIQUE CHECK(length(spkiSha256)=64 AND spkiSha256 NOT GLOB '*[^0-9a-f]*'),
 status TEXT NOT NULL CHECK(status IN ('active','retired','revoked','disabled')),
 notBeforeMs BIGINT NOT NULL CHECK(typeof(notBeforeMs)='integer' AND notBeforeMs BETWEEN 0 AND 9007199254740991),
 notAfterMs BIGINT NOT NULL CHECK(typeof(notAfterMs)='integer' AND notAfterMs BETWEEN 1 AND 9007199254740991 AND notAfterMs>notBeforeMs)
)`;
export const RUNTIME_OUTCOME_KEY_TRIGGERS = [
 `CREATE TRIGGER A1RuntimeOutcomeKey_no_replace BEFORE INSERT ON A1RuntimeOutcomeKey WHEN EXISTS (SELECT 1 FROM A1RuntimeOutcomeKey WHERE kid=NEW.kid OR spkiSha256=NEW.spkiSha256 OR rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'runtime_outcome_key_no_replace'); END`,
 `CREATE TRIGGER A1RuntimeOutcomeKey_immutable BEFORE UPDATE ON A1RuntimeOutcomeKey WHEN NEW.rowid IS NOT OLD.rowid OR NEW.kid IS NOT OLD.kid OR NEW.deploymentId IS NOT OLD.deploymentId OR NEW.signerId IS NOT OLD.signerId OR NEW.publicKeyPem IS NOT OLD.publicKeyPem OR NEW.spkiSha256 IS NOT OLD.spkiSha256 OR NEW.notBeforeMs IS NOT OLD.notBeforeMs OR NEW.notAfterMs IS NOT OLD.notAfterMs BEGIN SELECT RAISE(ABORT,'runtime_outcome_key_immutable'); END`,
 `CREATE TRIGGER A1RuntimeOutcomeKey_status BEFORE UPDATE ON A1RuntimeOutcomeKey WHEN NEW.status IS NOT OLD.status AND NOT ((OLD.status='active' AND NEW.status IN ('retired','revoked','disabled')) OR (OLD.status='retired' AND NEW.status IN ('revoked','disabled'))) BEGIN SELECT RAISE(ABORT,'runtime_outcome_key_status'); END`,
 `CREATE TRIGGER A1RuntimeOutcomeKey_no_delete BEFORE DELETE ON A1RuntimeOutcomeKey BEGIN SELECT RAISE(ABORT,'runtime_outcome_key_no_delete'); END`,
] as const;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/;
const HASH = /^[0-9a-f]{64}$/;
const norm = (s:string) => s.replace(/\bIF\s+NOT\s+EXISTS\b/i, "").replace(/\s+/g, " ").trim().replace(/;$/, "");
function denied():never { throw Error("runtime_outcome_registry_denied"); }
function time(v:unknown):number {
 if ((typeof v!=="number" && typeof v!=="bigint") || !Number.isSafeInteger(Number(v)) || Number(v)<0 || Object.is(v,-0)) return denied();
 return Number(v);
}
/** Strict public-only Ed25519 SPKI; DER round-trip rejects trailing bytes and noncanonical encoding. */
export function runtimeOutcomeSpkiSha256(pem:unknown):string {
 if(typeof pem!=="string" || pem.length>256 || !/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PUBLIC KEY-----\n?$/.test(pem)) return denied();
 const body=pem.replace("-----BEGIN PUBLIC KEY-----\n", "").replace(/\n-----END PUBLIC KEY-----\n?$/, "").replaceAll("\n", "");
 const der=Buffer.from(body,"base64");
 if(der.length!==44 || der.toString("base64")!==body) return denied();
 try {
  const key=createPublicKey({key:der,format:"der",type:"spki"});
  if(key.type!=="public" || key.asymmetricKeyType!=="ed25519" || !key.export({type:"spki",format:"der"}).equals(der)) return denied();
  return createHash("sha256").update(der).digest("hex");
 } catch { return denied(); }
}
export async function assertRuntimeOutcomeRegistrySchemaReady(tx:GrantSql):Promise<void> {
 const tables=await tx.query<{sql:string}>("SELECT sql FROM main.sqlite_master WHERE type='table' AND name='A1RuntimeOutcomeKey'");
 if(tables.length!==1 || norm(tables[0].sql)!==norm(RUNTIME_OUTCOME_KEY_DDL)) return denied();
 const triggers=await tx.query<{sql:string}>("SELECT sql FROM main.sqlite_master WHERE type='trigger' AND tbl_name='A1RuntimeOutcomeKey'");
 if(triggers.length!==RUNTIME_OUTCOME_KEY_TRIGGERS.length || triggers.some(t=>!RUNTIME_OUTCOME_KEY_TRIGGERS.some(s=>norm(s)===norm(t.sql)))) return denied();
 const indexes=await tx.query<{name:string;unique:number|bigint;origin:string;partial:number|bigint}>("PRAGMA main.index_list('A1RuntimeOutcomeKey')");
 const unique=indexes.filter(i=>Number(i.unique)===1);
 if(unique.length!==2) return denied();
 const seen=new Set<string>();
 for(const i of unique) {
  // These are SQLite-owned names; no aliases, expressions, partial or additional unique constraints.
  if(!/^sqlite_autoindex_A1RuntimeOutcomeKey_[12]$/.test(i.name) || Number(i.partial)!==0 || !["pk","u"].includes(i.origin)) return denied();
  const columns=await tx.query<{name:string;coll:string;key:number|bigint;desc:number|bigint}>(`PRAGMA main.index_xinfo('${i.name}')`);
  const keys=columns.filter(c=>Number(c.key)===1);
  const expected=i.origin==="pk"?"kid":"spkiSha256";
  if(keys.length!==1 || keys[0].name!==expected || keys[0].coll!=="BINARY" || Number(keys[0].desc)!==0 || seen.has(expected)) return denied();
  seen.add(expected);
 }
}
export type RuntimeOutcomePin = Readonly<{kid:string;deploymentId:string;signerId:string;outcomeKeyFingerprint:string}>;
export type RuntimeOutcomeLookup = Readonly<{nowMs:number;principal:RuntimeOutcomePin} & (
 {purpose:"new_dispatch"|"model_admission";dispatch?:never} |
 {purpose:"observe_dispatch";dispatch:RuntimeOutcomePin})>;
function pin(value:RuntimeOutcomePin):void {
 if(!value || [value.kid,value.deploymentId,value.signerId].some(v=>typeof v!=="string"||!ID.test(v)) || typeof value.outcomeKeyFingerprint!=="string" || !HASH.test(value.outcomeKeyFingerprint)) denied();
}
/** Server-only seam. Call AFTER acquiring the run write lock, inside the SAME writer
 * transaction as admission/dispatch/observation. Consume result there; never cache it.
 * principal and dispatch must come from authenticated server records, never HTTP/payload.
 * Observation requires the persisted dispatch pin; retirement never admits new work. */
export async function readRuntimeOutcomeRegistry(tx:GrantSql,lookup:RuntimeOutcomeLookup):Promise<ExecutionOutcomeKeyRegistry> {
 await assertRuntimeOutcomeRegistrySchemaReady(tx);
 const now=time(lookup.nowMs);pin(lookup.principal);
 if(!["new_dispatch","model_admission","observe_dispatch"].includes(lookup.purpose)) return denied();
 if(lookup.purpose==="observe_dispatch") pin(lookup.dispatch);
 const rows=await tx.query<Record<string,unknown>>("SELECT * FROM main.A1RuntimeOutcomeKey WHERE kid=?",lookup.principal.kid);
 if(rows.length!==1) return denied();
 const row=rows[0],start=time(row.notBeforeMs),end=time(row.notAfterMs);
 const fingerprint=runtimeOutcomeSpkiSha256(row.publicKeyPem);
 if(end<=start || now<start || now>=end || row.spkiSha256!==fingerprint || (row.status!=="active" && !(row.status==="retired"&&lookup.purpose==="observe_dispatch"))) return denied();
 for(const expected of [lookup.principal,...(lookup.purpose==="observe_dispatch"?[lookup.dispatch]:[])]) {
  if(row.kid!==expected.kid || row.deploymentId!==expected.deploymentId || row.signerId!==expected.signerId || fingerprint!==expected.outcomeKeyFingerprint) return denied();
 }
 const value=Object.freeze({pem:row.publicKeyPem as string,deploymentId:row.deploymentId as string,signerId:row.signerId as string,status:row.status as "active"|"retired",notBeforeMs:start,notAfterMs:end});
 // Do not expose Map.set/delete/clear on the returned read-only view.
 const map=new Map([[row.kid as string,value]]);
 const view:ExecutionOutcomeKeyRegistry=Object.freeze({get:map.get.bind(map),has:map.has.bind(map),entries:map.entries.bind(map),keys:map.keys.bind(map),values:map.values.bind(map),forEach:((fn:Parameters<ExecutionOutcomeKeyRegistry["forEach"]>[0],thisArg?:unknown)=>map.forEach((v,k)=>fn.call(thisArg,v,k,view))),size:1,[Symbol.iterator]:map[Symbol.iterator].bind(map)});
 return view;
}
