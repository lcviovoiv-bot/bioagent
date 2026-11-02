import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { verifyModelEvidence, authenticatedModelEvidence, type VerifiedModelEvidence } from "../src/lib/agent/runtime/a1-model-evidence";

const encoded = readFileSync(new URL("./fixtures/a1-model-evidence-v3-vectors.b64", import.meta.url), "ascii");
assert.match(encoded, /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/);
const raw = Buffer.from(encoded, "base64");
assert.equal(raw.toString("base64"), encoded);
const vectors = JSON.parse(raw.toString("utf8"));
const sha = (s:string|Buffer) => createHash("sha256").update(s).digest("hex");
const publicKey = createPublicKey({key:Buffer.from(vectors.publicKeySpkiBase64url,"base64url"),format:"der",type:"spki"});
const key = {pem:publicKey.export({format:"pem",type:"spki"}).toString(),deploymentId:"deployment",signerId:"test-only",status:"active" as const,notBeforeMs:1,notAfterMs:1793664000100};
const expected = {deploymentId:"deployment",signerId:"test-only",kid:"temporary-vector-key",keyFingerprint:vectors.spkiFingerprint};
const keys = new Map([[expected.kid,key]]), now = 1793664000000;
const canon = (v:any):string => v === null || typeof v !== "object" ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(canon).join(",")}]` : `{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`;

test("four Python synthetic v3 vectors authenticate with exact bytes and proof IDs", () => {
 assert.equal(sha(raw),"244f5797a01a225b72166bff5510da199514558c5b031a77285b190d142972ce");
 assert.equal(vectors.contractSha256,"af0e7f329fb1b9d5d6df554c75e88fa35eeb5355517dd59775b68a556a9a3c29");
 assert.equal(vectors.privateKeyPersisted,false); assert.equal(vectors.vectors.length,4);
 for (const v of vectors.vectors) {
  const record = authenticatedModelEvidence(verifyModelEvidence(v.token,keys,expected,now));
  assert.equal(record.envelopeJson,v.canonicalEnvelopeUtf8,v.name);
  assert.equal(record.proofId,v.proofId,v.name);
  assert.equal(record.envelope.identityDigest,v.identityDigest,v.name);
  assert.equal(authenticatedModelEvidence(verifyModelEvidence(v.token,keys,expected,now)).proofId,v.proofId);
  assert.ok(Object.isFrozen(record.envelope.identity));
 }
});

test("strict schema, digests, signing, key authority, windows and capability provenance", () => {
 const v = vectors.vectors[0], pair = generateKeyPairSync("ed25519");
 const ownKey = {...key,pem:pair.publicKey.export({format:"pem",type:"spki"}).toString()};
 const ownExpected = {...expected,keyFingerprint:sha(pair.publicKey.export({format:"der",type:"spki"}))};
 const ownKeys = new Map([[expected.kid,ownKey]]);
 const signBody = (body:string) => {const input=`a1-model-evidence-v1.${Buffer.from(body).toString("base64url")}`; return `${input}.${sign(null,Buffer.from(input),pair.privateKey).toString("base64url")}`;};
 const verifyBody = (body:string) => verifyModelEvidence(signBody(body),ownKeys,ownExpected,now);
 const mutate = (change:(x:any)=>void, rehashIdentity=false) => {const x=JSON.parse(v.canonicalEnvelopeUtf8); change(x); if (rehashIdentity) x.identityDigest=sha(canon(x.identity)); return canon(x);};
 assert.equal(authenticatedModelEvidence(verifyBody(v.canonicalEnvelopeUtf8)).proofId,v.proofId);
 assert.throws(()=>verifyBody(` ${v.canonicalEnvelopeUtf8}`));
 assert.throws(()=>verifyBody(v.canonicalEnvelopeUtf8.replace('"schema":1','"schema":1,"schema":1')));
 assert.throws(()=>verifyBody(v.canonicalEnvelopeUtf8.replace('"schema":1','"schema":1,"unknown":1')));
 assert.throws(()=>verifyBody(v.canonicalEnvelopeUtf8.replace('"sequence":1','"sequence":-0')));
 assert.throws(()=>verifyBody(mutate(x=>delete x.facts.quarantine)));
 const quarantined = JSON.parse(vectors.vectors.find((x:any)=>JSON.parse(x.canonicalEnvelopeUtf8).facts.quarantine).canonicalEnvelopeUtf8);
 // A historical report can carry the dispatch quarantine caused by a later allocation.
 // A DB writer must separately validate the triggering allocation and immutable quarantine.
 const laterQuarantine = structuredClone(quarantined);
 laterQuarantine.facts.quarantine.identityDigest = "f".repeat(64);
 assert.equal(authenticatedModelEvidence(verifyBody(canon(laterQuarantine))).envelope.facts.quarantine.identityDigest,"f".repeat(64));
 const badGeneration = structuredClone(laterQuarantine);
 badGeneration.facts.quarantine.fact.storageGeneration = "b".repeat(64);
 assert.throws(()=>verifyBody(canon(badGeneration)),/journal_binding_invalid/);
 const badInstance = structuredClone(laterQuarantine);
 badInstance.facts.quarantine.fact.journalInstanceId = "b".repeat(64);
 assert.throws(()=>verifyBody(canon(badInstance)),/journal_binding_invalid/);
 const futureFact = structuredClone(laterQuarantine);
 futureFact.facts.quarantine.fact.eventSequence = futureFact.journal.eventSequence + 1;
 assert.throws(()=>verifyBody(canon(futureFact)),/journal_binding_invalid/);
 for (const path of ["journal", "sending"]) {
  const x = JSON.parse(v.canonicalEnvelopeUtf8);
  const fact = path === "journal" ? x.journal : x.facts.sending.fact;
  fact.storageGeneration = "b".repeat(64);
  assert.throws(()=>verifyBody(canon(x)),/journal_binding_invalid/);
 }
 const base = JSON.parse(v.canonicalEnvelopeUtf8);
 const q = structuredClone(quarantined.facts.quarantine);
 const allocationCase = structuredClone(base);
 allocationCase.kind = "allocation";
 allocationCase.facts = {allocation:{schema:1,identityDigest:base.identityDigest,allocated:true,fact:structuredClone(base.journal),previousCompletedProofId:null},registrationDigest:base.identity.registrationDigest,precedingSettledProjectionDigest:null,precedingDeliveryProofId:null};
 const barrierCase = structuredClone(base);
 barrierCase.kind = "commit_unknown";
 barrierCase.facts = {ledger:null,allocationBarrier:{schema:1,identityDigest:base.identityDigest,admissionDigest:"a".repeat(64),state:"never_armed_barrier",fact:structuredClone(base.journal)},quarantine:q};
 const deliveryCase = structuredClone(base);
 deliveryCase.facts.delivery = {schema:1,identityDigest:base.identityDigest,responseSha256:base.facts.ledger.call.responseSha256,responseBytes:base.facts.ledger.call.responseBytes,offerFact:structuredClone(base.journal),receiptFact:structuredClone(base.journal),nonceSha256:"a".repeat(64),receiptDigest:"a".repeat(64),controllerSessionId:"a".repeat(64),offerAttempts:1,state:"received_no_replay"};
 for (const [sample, selector] of [[allocationCase,(x:any)=>x.facts.allocation.fact],[barrierCase,(x:any)=>x.facts.allocationBarrier.fact],[deliveryCase,(x:any)=>x.facts.delivery.offerFact],[deliveryCase,(x:any)=>x.facts.delivery.receiptFact]] as const) {
  assert.doesNotThrow(()=>verifyBody(canon(sample)));
  const altered = structuredClone(sample); selector(altered).journalInstanceId = "b".repeat(64);
  assert.throws(()=>verifyBody(canon(altered)),/journal_binding_invalid/);
 }
 const mixedSending = JSON.parse(v.canonicalEnvelopeUtf8);
 mixedSending.facts.sending.fact.journalInstanceId = "b".repeat(64);
 assert.throws(()=>verifyBody(canon(mixedSending)),/journal_binding_invalid/);
 laterQuarantine.facts.quarantine.dispatchId = "other-dispatch";
 assert.throws(()=>verifyBody(canon(laterQuarantine)),/binding_invalid/);
 quarantined.facts.quarantine.reason="invented";
 assert.throws(()=>verifyBody(canon(quarantined)));
 assert.throws(()=>verifyBody(mutate(x=>x.identity.binding.runId="different",true)),/binding_digest_invalid/);
 assert.throws(()=>verifyBody(mutate(x=>x.identity.model="different",true)),/model_request_digest_invalid/);
 assert.throws(()=>verifyBody(mutate(x=>x.identityDigest="0".repeat(64))),/identity_digest_invalid/);
 assert.throws(()=>authenticatedModelEvidence({} as VerifiedModelEvidence));
 assert.throws(()=>authenticatedModelEvidence({...verifyModelEvidence(v.token,keys,expected,now)} as VerifiedModelEvidence));
 assert.throws(()=>verifyModelEvidence(v.token,keys,{...expected,keyFingerprint:"0".repeat(64)},now));
 assert.throws(()=>verifyModelEvidence(v.token,keys,{...expected,signerId:"other"},now));
 for (const status of ["revoked","disabled"] as const) assert.throws(()=>verifyModelEvidence(v.token,new Map([[expected.kid,{...key,status}]]),expected,now));
 assert.throws(()=>verifyModelEvidence(v.token,new Map(),expected,now));
 assert.equal(authenticatedModelEvidence(verifyModelEvidence(v.token,new Map([[expected.kid,{...key,status:"retired"}]]),expected,now)).proofId,v.proofId);
 assert.throws(()=>verifyModelEvidence(v.token,keys,expected,now-1));
 assert.throws(()=>verifyModelEvidence(v.token,keys,expected,key.notAfterMs));
 assert.throws(()=>verifyModelEvidence(v.token,keys,expected,0));
 assert.throws(()=>verifyModelEvidence(v.token.slice(0,-1)+(v.token.endsWith("A")?"B":"A"),keys,expected,now));
 assert.throws(()=>verifyModelEvidence("x".repeat(16385),keys,expected,now));
});




