import { assertNoPrestartFence } from "./runtime-prestart-failure-close";
import { createHash } from "node:crypto";
import type { GrantSql } from "./a1-execution-grant-store";
export const CLOSING_SEAL_DDL=`CREATE TABLE A1ClosingSeal (
 runId TEXT NOT NULL PRIMARY KEY, sealId TEXT NOT NULL UNIQUE,
 bindingJson TEXT NOT NULL, reason TEXT NOT NULL CHECK(reason IN ('guardian_stop','authority_lost','reconcile_required')),
 inventoryJson TEXT NOT NULL, inventoryDigest TEXT NOT NULL CHECK(length(inventoryDigest)=64 AND inventoryDigest NOT GLOB '*[^0-9a-f]*'),
 sealedAtMs BIGINT NOT NULL CHECK(typeof(sealedAtMs)='integer' AND sealedAtMs BETWEEN 0 AND 9007199254740991),
 protocol TEXT NOT NULL CHECK(protocol='a1-run-closing-seal-v1')
)`;
export const CLOSING_SEAL_TRIGGERS=[
 `CREATE TRIGGER A1ClosingSeal_no_update BEFORE UPDATE ON A1ClosingSeal BEGIN SELECT RAISE(ABORT,'closing_seal_immutable'); END`,
 `CREATE TRIGGER A1ClosingSeal_no_delete BEFORE DELETE ON A1ClosingSeal BEGIN SELECT RAISE(ABORT,'closing_seal_immutable'); END`,
 `CREATE TRIGGER A1ClosingSeal_no_replace BEFORE INSERT ON A1ClosingSeal WHEN EXISTS(SELECT 1 FROM A1ClosingSeal WHERE runId=NEW.runId OR sealId=NEW.sealId) BEGIN SELECT RAISE(ABORT,'closing_seal_immutable'); END`,
] as const;
const norm=(s:string)=>s.replace(/\bIF\s+NOT\s+EXISTS\b/gi,"").replace(/\s+/g," ").trim().replace(/;$/,"");
export async function assertClosingSealSchema(tx:GrantSql){
 for(const [type,name,sql] of [["table","A1ClosingSeal",CLOSING_SEAL_DDL],...CLOSING_SEAL_TRIGGERS.map(sql=>["trigger",sql.split(" ")[2],sql])]){
  const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",type,name);
  if(rows.length!==1||norm(rows[0].sql)!==norm(sql))throw Error("closing_seal_schema_not_ready");
 }
}
export async function readClosingSealPresence(tx:GrantSql,runId:string){
 await assertClosingSealSchema(tx);
 const rows=await tx.query<{runId:string;sealId:string;bindingJson:string;reason:string;inventoryJson:string;inventoryDigest:string;sealedAtMs:number|bigint;protocol:string}>("SELECT * FROM A1ClosingSeal WHERE runId=?",runId);
 if(rows.length>1)throw Error("closing_seal_invalid");return rows[0]??null;
}
/** Admission/renewal boundary only. Never put this in a universal transaction lock. */
export async function assertRunNotClosing(tx:GrantSql,runId:string){await assertNoPrestartFence(tx,runId);if(await readClosingSealPresence(tx,runId))throw Error("a1_run_closing");}
export async function assertDispatchNotClosing(tx:GrantSql,dispatchId:string){
 const rows=await tx.query<{runId:string}>("SELECT runId FROM RuntimeExecutionOutcomeDispatchBinding WHERE dispatchId=?",dispatchId);
 if(rows.length!==1)throw Error("closing_dispatch_binding_invalid");await assertRunNotClosing(tx,rows[0].runId);
}

export const closingBindingFields=["runId","revisionId","dispatchId","revision","userId","projectId","approvedContentDigest","requestDigest","deploymentId","signerId","kid","keyFingerprint","executionId","instance","startNonce","epoch"] as const;
export function closingCanonical(v:unknown):string {
 if(typeof v==="bigint"){const n=Number(v);if(!Number.isSafeInteger(n))throw Error("closing_inventory_invalid");return String(n);}
 if(v===null||typeof v==="string"||typeof v==="boolean")return JSON.stringify(v);
 if(typeof v==="number"&&Number.isSafeInteger(v))return JSON.stringify(v);
 if(Array.isArray(v))return `[${v.map(closingCanonical).join(",")}]`;
 if(v&&typeof v==="object")return `{${Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>`${JSON.stringify(k)}:${closingCanonical(x)}`).join(",")}}`;
 throw Error("closing_inventory_invalid");
}
export async function readClosingSeal(tx:GrantSql,runId:string){
 const row=await readClosingSealPresence(tx,runId);if(!row)return null;
 const bad=():never=>{throw Error("closing_seal_invalid");};
 try {
 const hex=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
 const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==="object"&&!Array.isArray(v);
 const binding=(v:unknown):v is Record<string,any>=>object(v)&&Object.keys(v).length===closingBindingFields.length&&closingBindingFields.every(k=>k==="epoch"||k==="revision"?Number.isSafeInteger(v[k])&&v[k]>=1:typeof v[k]==="string"&&v[k].length>0)&&["approvedContentDigest","requestDigest","keyFingerprint"].every(k=>hex(v[k]));
 const b=JSON.parse(row.bindingJson),i=JSON.parse(row.inventoryJson),time=Number(row.sealedAtMs);
 if(row.runId!==runId||row.protocol!=="a1-run-closing-seal-v1"||!hex(row.sealId)||!Number.isSafeInteger(time)||time<0||!["guardian_stop","authority_lost","reconcile_required"].includes(row.reason)||!binding(b)||b.runId!==runId||closingCanonical(b)!==row.bindingJson||!object(i)||closingCanonical(i)!==row.inventoryJson||!hex(row.inventoryDigest)||createHash("sha256").update(row.inventoryJson).digest("hex")!==row.inventoryDigest)bad();
 if(i.schema!==1||i.runId!==runId||i.externalModelHighWater!=="unknown"||i.completeExternalObligations!==false||i.cleanupAccepted!==false||i.financialAccepted!==false)bad();
 const lists=["dispatches","grants","bootstraps","docker","started","exec","registrations","model"];
 if(!lists.every(k=>Array.isArray(i[k]))||!object(i.counts))bad();
 const ds=new Map<string,Record<string,any>>();
 for(const d of i.dispatches){if(!binding(d)||d.runId!==runId||ds.has(d.dispatchId))bad();ds.set(d.dispatchId,d);}
 if(!ds.has(b.dispatchId)||closingCanonical(ds.get(b.dispatchId))!==row.bindingJson)bad();
 for(const k of ["grants","bootstraps","docker","started","exec","registrations"]){
  for(const r of i[k]){if(!object(r)||typeof r.dispatchId!=="string")bad();const d=ds.get(r.dispatchId);if(!d)bad();for(const key of closingBindingFields){if(key in r&&!(k==="grants"&&r[key]===null)&&r[key]!==d![key])bad();}}
 }
 if(i.model.length!==ds.size)bad();const models=new Set<string>();
 for(const m of i.model){if(!object(m)||!ds.has(m.dispatchId)||models.has(m.dispatchId)||m.admittedOperationIds!==null||m.externalHighWaterComplete!==false||m.state!==(i.registrations.some((r:any)=>r.dispatchId===m.dispatchId)?"registered_external_highwater_unknown":"unregistered_external_highwater_unknown"))bad();models.add(m.dispatchId);}
 for(const k of ["dispatches","docker","exec","registrations"])if(i.counts[k]!==i[k].length)bad();
 return row;
 }catch{throw Error("closing_seal_invalid");}
}

