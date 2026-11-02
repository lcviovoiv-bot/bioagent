import { createHash, createPublicKey, verify } from "node:crypto";
import type { ExecutionOutcomeKeyRegistry } from "./a1-execution-outcome-receipt";

export const MODEL_EVIDENCE_PROTOCOL = "a1-model-evidence-v1";

const hash = /^[0-9a-f]{64}$/;
const string = (v: unknown) => typeof v === "string" && Array.from(v).length >= 1 && Array.from(v).length <= 256;
const sha = (v: unknown) => typeof v === "string" && hash.test(v);
const uint = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && !Object.is(v, -0);
const pos = (v: unknown) => uint(v) && (v as number) >= 1;
const int = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && !Object.is(v, -0);
type Check = (v: any) => boolean;
const lit = (x: unknown): Check => v => v === x;
const one = (...values: unknown[]): Check => v => values.includes(v);
const nullable = (c: Check): Check => v => v === null || c(v);
const obj = (fields: Record<string, Check>): Check => v => {
  if (!v || typeof v !== "object" || Array.isArray(v) || Object.getPrototypeOf(v) !== Object.prototype) return false;
  const keys = Object.keys(v);
  return keys.length === Object.keys(fields).length && keys.every(k => Object.hasOwn(fields, k) && fields[k](v[k]));
};
const binding = obj({runId:string,revisionId:string,revision:pos,userId:string,projectId:string,dispatchId:string,executionId:string,instance:string,startNonce:string,epoch:pos,guardianGeneration:sha,storageGeneration:sha,requestDigest:sha,approvedContentDigest:sha,modelPolicyHash:sha});
const policy = obj({namespace:lit("model-routing"),key:lit("a1-platform-model-policy"),configVersion:pos,configHash:sha,modelPolicyHash:sha});
const deployment = obj({schema:lit(1),deploymentId:string,configVersion:pos,configHash:sha,ledgerSchemaId:lit("model-ledger-guardian-v1"),ledgerInstanceId:sha,contextRegistryDigest:sha,providerProfileDigest:sha});
const ceiling = obj({tokens:pos,validatorId:string,payloadDigest:sha});
const identity = obj({schema:lit(1),binding,bindingDigest:sha,registrationDigest:sha,policyPin:policy,deploymentPin:deployment,sequence:pos,requestId:sha,operationId:sha,inputBodySha256:sha,modelRequestDigest:sha,providerBodySha256:sha,model:string,promptCeiling:ceiling,completionLimit:pos});
const journal = obj({journalSchemaId:lit("a1-model-bridge-journal-v1"),journalInstanceId:sha,storageGeneration:sha,eventSequence:pos,eventDigest:sha,previousEventDigest:nullable(sha)});
const call = obj({runId:string,revision:(v: unknown) => typeof v === "string" && /^[1-9][0-9]*$/.test(v) && Number.isSafeInteger(Number(v)),requestId:sha,payloadDigest:sha,promptCeiling:pos,completionLimit:pos,reservedCostMicrofen:uint,status:one("reserved","unknown","overrun","settled"),promptUsage:nullable(uint),completionUsage:nullable(uint),actualCostMicrofen:nullable(uint),responseSha256:nullable(sha),responseBytes:nullable(uint)});
const approval = obj({requestCount:uint,committedCostMicrofen:uint,reservedCostMicrofen:uint,blocked:(v:unknown)=>typeof v === "boolean",sealed:(v:unknown)=>typeof v === "boolean",capabilityRevoked:(v:unknown)=>typeof v === "boolean"});
const ledger = obj({schema:lit(1),domain:lit("a1-model-ledger-call-v1"),ledgerSchemaId:lit("model-ledger-guardian-v1"),ledgerInstanceId:sha,ledgerSchemaDigest:sha,registrationDigest:sha,bindingDigest:sha,approvalPolicyDigest:sha,presence:one("present","absent"),call:nullable(call),approval});
const allocation = obj({schema:lit(1),identityDigest:sha,allocated:lit(true),fact:journal,previousCompletedProofId:nullable(sha)});
const sending = obj({schema:lit(1),identityDigest:sha,admissionDigest:sha,reservationProjectionDigest:sha,state:lit("sending_consumed"),fact:journal});
const barrier = obj({schema:lit(1),identityDigest:sha,admissionDigest:sha,state:lit("never_armed_barrier"),fact:journal});
const child = obj({schema:lit(1),senderInstanceId:nullable(sha),state:one("never_created","deny_ack","exited"),operationId:sha,wasArmed:lit(false),denyEpoch:pos,controlSequence:nullable(pos),exitCode:nullable(int)});
const delivery = obj({schema:lit(1),identityDigest:sha,responseSha256:sha,responseBytes:pos,offerFact:journal,receiptFact:journal,nonceSha256:sha,receiptDigest:sha,controllerSessionId:sha,offerAttempts:lit(1),state:lit("received_no_replay")});
const quarantine = obj({schema:lit(1),dispatchId:string,identityDigest:sha,reason:one("admission_reconcile","reservation_unresolved","provider_send_unknown","finalize_readback_pending","known_reservation_lost","delivery_oversize","delivery_lost","delivery_ack_unknown","proven_absent","integrity_failure","stopped"),fact:journal,permanent:lit(true)});
const facts: Record<string, Check> = {
 allocation:obj({allocation,registrationDigest:sha,precedingSettledProjectionDigest:nullable(sha),precedingDeliveryProofId:nullable(sha)}),
 settled:obj({ledger,sending,delivery:nullable(delivery),quarantine:nullable(quarantine)}),
 reserved_unknown:obj({ledger,sending:nullable(sending),responseSha256:lit(null),quarantine}),
 commit_unknown:obj({ledger:lit(null),allocationBarrier:barrier,quarantine}),
 proven_absent:obj({ledger,allocationBarrier:barrier,child,quarantine}),
};
const envelope = obj({schema:lit(1),protocol:lit(MODEL_EVIDENCE_PROTOCOL),alg:lit("Ed25519"),deploymentId:string,signerId:string,kid:string,identity,identityDigest:sha,kind:one(...Object.keys(facts)),journal,facts:(v:unknown)=>!!v && typeof v === "object",issuedAtMs:uint});
function fail(code: string): never { throw new Error(`model_evidence_${code}`); }
function canonical(v: any): string {
 if (typeof v === "string") { if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v)) fail("invalid_unicode"); return JSON.stringify(v); }
 if (v === null || typeof v === "boolean") return JSON.stringify(v);
 if (typeof v === "number") { if (!int(v)) fail("invalid_number"); return JSON.stringify(v); }
 if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
 if (!v || typeof v !== "object" || Object.getPrototypeOf(v) !== Object.prototype) fail("invalid_value");
 return `{${Object.keys(v).sort().map(k=>`${canonical(k)}:${canonical(v[k])}`).join(",")}}`;
}
function validate(v: any): void {
 if (!envelope(v) || !facts[v.kind](v.facts)) fail("schema_invalid");
 const i = v.identity, f = v.facts;
 if (createHash("sha256").update(canonical(i),"utf8").digest("hex") !== v.identityDigest) fail("identity_digest_invalid");
 if (createHash("sha256").update(canonical(i.binding),"utf8").digest("hex") !== i.bindingDigest) fail("binding_digest_invalid");
 const prepared = {schema:1,bindingDigest:i.bindingDigest,registrationDigest:i.registrationDigest,policyPin:i.policyPin,deploymentPin:i.deploymentPin,inputBodySha256:i.inputBodySha256,providerBodySha256:i.providerBodySha256,model:i.model,providerProfileDigest:i.deploymentPin.providerProfileDigest,promptCeiling:i.promptCeiling,completionLimit:i.completionLimit};
 if (createHash("sha256").update("a1-model-request-v1\n").update(canonical(prepared),"utf8").digest("hex") !== i.modelRequestDigest) fail("model_request_digest_invalid");

 if (v.deploymentId !== i.deploymentPin.deploymentId || i.binding.modelPolicyHash !== i.policyPin.modelPolicyHash || i.promptCeiling.payloadDigest !== i.providerBodySha256) fail("binding_invalid");
 for (const x of [f.allocation,f.sending,f.delivery,f.allocationBarrier]) if (x && x.identityDigest !== v.identityDigest) fail("binding_invalid");
 if (f.quarantine && f.quarantine.dispatchId !== i.binding.dispatchId) fail("binding_invalid");
 // Compare only signed references; this does not establish actual journal readback.
 const refs = [v.journal, f.allocation?.fact, f.sending?.fact, f.allocationBarrier?.fact,
   f.delivery?.offerFact, f.delivery?.receiptFact, f.quarantine?.fact].filter(Boolean);
 if (refs.some((ref: any) => ref.storageGeneration !== i.binding.storageGeneration
   || ref.journalInstanceId !== v.journal.journalInstanceId || ref.eventSequence > v.journal.eventSequence)) fail("journal_binding_invalid");
 if (v.kind === "allocation" && (f.registrationDigest !== i.registrationDigest || (i.sequence === 1) !== (f.allocation.previousCompletedProofId === null))) fail("binding_invalid");
 if (f.ledger) {
  const l = f.ledger, c = l.call;
  if (l.registrationDigest !== i.registrationDigest || l.bindingDigest !== i.bindingDigest || l.ledgerInstanceId !== i.deploymentPin.ledgerInstanceId || (l.presence === "absent") !== (c === null)) fail("binding_invalid");
  if (c && (c.runId !== i.binding.runId || c.revision !== String(i.binding.revision) || c.requestId !== i.requestId || c.payloadDigest !== i.providerBodySha256 || c.promptCeiling !== i.promptCeiling.tokens || c.completionLimit !== i.completionLimit)) fail("binding_invalid");
  if (v.kind === "settled" && (!c || c.status !== "settled" || c.promptUsage === null || c.completionUsage === null || c.actualCostMicrofen === null || c.responseSha256 === null || c.responseBytes === null)) fail("binding_invalid");
  if (v.kind === "reserved_unknown" && (!c || !["reserved","unknown","overrun"].includes(c.status))) fail("binding_invalid");
  if (v.kind === "proven_absent" && (c !== null || !l.approval.sealed)) fail("binding_invalid");
  if (f.delivery && (f.delivery.responseSha256 !== c.responseSha256 || f.delivery.responseBytes !== c.responseBytes)) fail("binding_invalid");
 }
 if (f.child && f.child.operationId !== i.operationId) fail("binding_invalid");
}
declare const authenticated: unique symbol;
export type VerifiedModelEvidence = Readonly<{readonly [authenticated]: true}>;
export type AuthenticatedModelEvidence = Readonly<{envelope: Readonly<Record<string, any>>; token:string; envelopeJson:string; proofId:string; keyFingerprint:string; verifiedAtMs:number; verification:"signature_authenticated_v1"}>;
const verified = new WeakMap<object, AuthenticatedModelEvidence>();
/** Authentication only: signed claims are not proof of a ledger or journal readback. */
export function verifyModelEvidence(token: string, keys: ExecutionOutcomeKeyRegistry, expected: Readonly<{deploymentId:string;signerId:string;kid:string;keyFingerprint:string}>, nowMs = Date.now()): VerifiedModelEvidence {
 if (typeof token !== "string" || Buffer.byteLength(token, "utf8") > 16384 || !uint(nowMs)) fail("format_invalid");
 const p = token.split(".");
 if (p.length !== 3 || p[0] !== MODEL_EVIDENCE_PROTOCOL || !/^[A-Za-z0-9_-]+$/.test(p[1]) || !/^[A-Za-z0-9_-]+$/.test(p[2])) fail("format_invalid");
 const bytes = Buffer.from(p[1],"base64url"), sig = Buffer.from(p[2],"base64url");
 if (bytes.toString("base64url") !== p[1] || sig.toString("base64url") !== p[2] || sig.length !== 64) fail("format_invalid");
 let v: any; try { v = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(bytes)); } catch { fail("format_invalid"); }
 validate(v); const json = canonical(v);
 if (!Buffer.from(json,"utf8").equals(bytes)) fail("noncanonical_payload");
 const k = keys.get(v.kid);
 if (!k || (k.status !== "active" && k.status !== "retired")) fail("key_invalid");
 if (!expected || !sha(expected.keyFingerprint) || v.deploymentId !== expected.deploymentId || v.signerId !== expected.signerId || v.kid !== expected.kid || k.deploymentId !== v.deploymentId || k.signerId !== v.signerId) fail("key_binding_invalid");
 if (!uint(k.notBeforeMs) || !pos(k.notAfterMs) || k.notAfterMs <= k.notBeforeMs || nowMs < k.notBeforeMs || nowMs >= k.notAfterMs || v.issuedAtMs < k.notBeforeMs || v.issuedAtMs >= k.notAfterMs || v.issuedAtMs > nowMs) fail("key_window_invalid");
 let fingerprint: string;
 try { const key = createPublicKey(k.pem); fingerprint = createHash("sha256").update(key.export({type:"spki",format:"der"})).digest("hex"); if (key.asymmetricKeyType !== "ed25519" || fingerprint !== expected.keyFingerprint || !verify(null,Buffer.from(`${p[0]}.${p[1]}`,"ascii"),key,sig)) fail("signature_invalid"); } catch { fail("signature_invalid"); }
 const freeze = (x:any):any => { if (x && typeof x === "object") { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
 const result = Object.freeze({}) as VerifiedModelEvidence;
 verified.set(result,Object.freeze({envelope:freeze(v),token,envelopeJson:json,proofId:createHash("sha256").update(`${MODEL_EVIDENCE_PROTOCOL}\n`).update(bytes).digest("hex"),keyFingerprint:fingerprint,verifiedAtMs:nowMs,verification:"signature_authenticated_v1"}));
 return result;
}
export function authenticatedModelEvidence(value: VerifiedModelEvidence): AuthenticatedModelEvidence { const record = value && typeof value === "object" && verified.get(value); if (!record) fail("verification_required"); return record; }




