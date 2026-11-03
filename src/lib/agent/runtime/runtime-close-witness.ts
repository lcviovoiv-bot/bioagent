import {createHash, createPublicKey, verify} from "node:crypto";

/** Deliberately incompatible with execution outcomes, model receipts and KMS tickets. */
export const CLOSE_WITNESS_DOMAIN = "bga-financial-close-witness-v1";
export const CLOSE_FACTS = ["issuer_revoked", "exec_contained", "model_sealed", "metering_final", "funding_isolated"] as const;
export type CloseFact = typeof CLOSE_FACTS[number];
export type CloseWitness = Readonly<{
  version: 1; deploymentId: string; kid: string; signerId: string;
  runId: string; sealDigest: string; fact: CloseFact; sequence: number;
  sourceId: string; sourceGeneration: string; highWater: number;
  pending: 0; unknown: 0; futureWrites: "denied";
  cpuMillis: number; modelMicrofen: number; issuedAtMs: number;
}>;
export type CloseWitnessKey = Readonly<{
  pem: string; deploymentId: string; signerId: string; facts: readonly CloseFact[];
  sourceId: string; sourceGeneration: string; notBeforeMs: number; notAfterMs: number;
  status: "active" | "retired" | "revoked";
}>;
/** Server-owned configuration, never built from request JSON. A key authenticates
 * a claim only. The backing reader below must independently read the authority's
 * durable journal at exactly this generation and sequence. */
export type CloseWitnessRegistry = ReadonlyMap<string, CloseWitnessKey>;
export interface CloseWitnessBacking {
  read(sourceId: string, sourceGeneration: string, sequence: number): Promise<CloseWitness | null>;
}
const fields = ["version","deploymentId","kid","signerId","runId","sealDigest","fact","sequence","sourceId","sourceGeneration","highWater","pending","unknown","futureWrites","cpuMillis","modelMicrofen","issuedAtMs"] as const;
export const closeHash = (value: string) => createHash("sha256").update(value).digest("hex");
const fail = (): never => {throw Error("close_witness_untrusted");};
export function closeWitnessJson(value: unknown): string {
  if(!value || typeof value!=="object" || Array.isArray(value)) return fail();
  const v=value as Record<string,unknown>;
  if(Reflect.ownKeys(v).length!==fields.length || fields.some(k=>!Object.hasOwn(v,k))) return fail();
  for(const k of fields) if(!Object.getOwnPropertyDescriptor(v,k)?.enumerable || !("value" in Object.getOwnPropertyDescriptor(v,k)!)) return fail();
  for(const k of ["deploymentId","kid","signerId","runId","sourceId","sourceGeneration"] as const) if(typeof v[k]!=="string" || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/.test(v[k] as string)) return fail();
  if(v.version!==1 || !CLOSE_FACTS.includes(v.fact as CloseFact) || typeof v.sealDigest!=="string" || !/^[0-9a-f]{64}$/.test(v.sealDigest) || v.pending!==0 || v.unknown!==0 || v.futureWrites!=="denied") return fail();
  for(const k of ["sequence","highWater","cpuMillis","modelMicrofen","issuedAtMs"] as const) if(!Number.isSafeInteger(v[k]) || Number(v[k])<(k==="sequence"?1:0) || Object.is(v[k],-0)) return fail();
  if(v.fact!=="metering_final" && (v.cpuMillis!==0 || v.modelMicrofen!==0)) return fail();
  return JSON.stringify(Object.fromEntries(fields.map(k=>[k,v[k]])));
}
export function closeWitnessSigningInput(value: unknown): Buffer {
  return Buffer.from(`${CLOSE_WITNESS_DOMAIN}.${Buffer.from(closeWitnessJson(value)).toString("base64url")}`,"ascii");
}
declare const brand: unique symbol;
export type VerifiedCloseWitness = Readonly<{readonly [brand]:true}>;
const authenticated=new WeakMap<object,Readonly<{payload:CloseWitness;token:string;keyFingerprint:string}>>();
function authorize(payload:CloseWitness,token:string,registry:CloseWitnessRegistry,now:number):string {
  const key=registry.get(payload.kid);
  if(!key || !["active","retired"].includes(key.status) || key.deploymentId!==payload.deploymentId || key.signerId!==payload.signerId || !key.facts.includes(payload.fact) || key.sourceId!==payload.sourceId || key.sourceGeneration!==payload.sourceGeneration) return fail();
  if(!Number.isSafeInteger(now) || !Number.isSafeInteger(key.notBeforeMs) || !Number.isSafeInteger(key.notAfterMs) || key.notBeforeMs<0 || key.notAfterMs<=key.notBeforeMs || payload.issuedAtMs<key.notBeforeMs || payload.issuedAtMs>=key.notAfterMs || now<key.notBeforeMs || now>=key.notAfterMs || payload.issuedAtMs>now) return fail();
  const pub=createPublicKey(key.pem);
  if(pub.asymmetricKeyType!=="ed25519" || !verify(null,closeWitnessSigningInput(payload),pub,Buffer.from(token.split(".")[2],"base64url"))) return fail();
  return createHash("sha256").update(pub.export({type:"spki",format:"der"})).digest("hex");
}
export async function verifyCloseWitness(token:string, registry:CloseWitnessRegistry, backing:CloseWitnessBacking, now=Date.now()):Promise<VerifiedCloseWitness> {
  if(typeof token!=="string" || token.length>16384 || !Number.isSafeInteger(now) || now<0) return fail();
  const p=token.split(".");
  if(p.length!==3 || p[0]!==CLOSE_WITNESS_DOMAIN || !p.slice(1).every(x=>/^[A-Za-z0-9_-]+$/.test(x))) return fail();
  const bytes=Buffer.from(p[1],"base64url"), signature=Buffer.from(p[2],"base64url");
  if(bytes.toString("base64url")!==p[1] || signature.toString("base64url")!==p[2] || signature.length!==64) return fail();
  let value:unknown; try{value=JSON.parse(bytes.toString("utf8"));}catch{return fail();}
  const json=closeWitnessJson(value), payload=JSON.parse(json) as CloseWitness;
  if(!Buffer.from(json).equals(bytes)) return fail();
  const keyFingerprint=authorize(payload,token,registry,now);
  const durable=await backing.read(payload.sourceId,payload.sourceGeneration,payload.sequence);
  if(!durable || closeWitnessJson(durable)!==json) return fail();
  const result=Object.freeze({}) as VerifiedCloseWitness;
  authenticated.set(result,Object.freeze({payload:Object.freeze(payload),token,keyFingerprint}));
  return result;
}
export function authenticatedCloseWitness(value:VerifiedCloseWitness) {
  const record=authenticated.get(value); if(!record) return fail();
  return Object.freeze({payload:record.payload,token:record.token,keyFingerprint:record.keyFingerprint});
}
/** Synchronous current authorization under the SQLite writer lock. The branded
 * backing observation alone is not a lease on authority or key validity. */
export function reauthorizeCloseWitness(value:VerifiedCloseWitness,currentRegistry:CloseWitnessRegistry):void {
  const r=authenticated.get(value);if(!r)return fail();
  if(authorize(r.payload,r.token,currentRegistry,Date.now())!==r.keyFingerprint)return fail();
}
/** No production journal/registry implementation is installed by this module. */
export const unavailableCloseBacking:CloseWitnessBacking=Object.freeze({async read(){throw Error("close_authority_backing_unavailable");}});
