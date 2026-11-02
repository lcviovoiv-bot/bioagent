import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { signExecutionTicket, verifyExecutionTicket, type ExecutionTicket } from "../src/lib/agent/runtime/a1-execution-ticket";
const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1", privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const payload: ExecutionTicket = { version: 1, action: "stage", issuer: "bioagent-control", audience: "a1-worker", kid: "key-1", jti: "ticket-1", runId: "run-1", revisionId: "rev-1", userId: "user-1", projectId: "project-1", approvedContentDigest: "a".repeat(64), issuedAt: 1000, notBefore: 1000, expiresAt: 2000 };
const keys = new Map([[payload.kid, pair.publicKey]]);
const token = () => signExecutionTicket(payload, pair.privateKey);
function rawTicket(bytes: Buffer) {
  const signed = `BAEG1.${bytes.toString("base64url")}`;
  return signed + "." + sign("sha256", Buffer.from(signed), { key: pair.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
}
test("fixed protocol verifies only matching identity and action during validity", () => {
  assert.deepEqual(verifyExecutionTicket(token(), keys, payload, 1500), payload);
  for (const key of ["issuer", "audience", "runId", "revisionId", "userId", "projectId", "approvedContentDigest"] as const) assert.throws(() => verifyExecutionTicket(token(), keys, { ...payload, [key]: "other" }, 1500));
  assert.throws(() => verifyExecutionTicket(token(), keys, { ...payload, action: "execute" }, 1500));
  for (const now of [999, 2000, NaN, Infinity, -1, 1.5]) assert.throws(() => verifyExecutionTicket(token(), keys, payload, now));
});
test("unknown key, tampering and other receipt protocol cannot verify", () => {
  assert.throws(() => verifyExecutionTicket(token(), new Map(), payload, 1500));
  const wrong = generateKeyPairSync("ec", { namedCurve: "prime256v1", privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  assert.throws(() => verifyExecutionTicket(token(), new Map([[payload.kid, wrong.publicKey]]), payload, 1500));
  assert.throws(() => verifyExecutionTicket(token().replace("BAEG1", "MODEL1"), keys, payload, 1500));
  const parts = token().split("."); parts[1] = Buffer.from(JSON.stringify({ ...payload, runId: "other" })).toString("base64url");
  assert.throws(() => verifyExecutionTicket(parts.join("."), keys, { ...payload, runId: "other" }, 1500));
});
test("even correctly signed noncanonical JSON and malformed UTF-8 are refused", () => {
  const canonical = JSON.stringify(payload);
  const variants = [canonical + " ", canonical.replace('"version":1', '"version":1,"version":1'), canonical.replace('"version":1', '"version":1.0'), canonical.replace('"version":1', '"version":1e0'), canonical.replace('"stage"', '"\\u0073tage"'), "\ufeff" + canonical];
  for (const value of variants) assert.throws(() => verifyExecutionTicket(rawTicket(Buffer.from(value)), keys, payload, 1500));
  assert.throws(() => verifyExecutionTicket(rawTicket(Buffer.from([0xff, 0xfe])), keys, payload, 1500));
});
test("signer rejects extra claims, wrong curves and long lifetimes", () => {
  assert.throws(() => signExecutionTicket({ ...payload, expiresAt: 61001 }, pair.privateKey));
  assert.throws(() => signExecutionTicket({ ...payload, privateKey: "no" } as ExecutionTicket, pair.privateKey));
  const wrong = generateKeyPairSync("ec", { namedCurve: "secp384r1", privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  assert.throws(() => signExecutionTicket(payload, wrong.privateKey));
});
test("accepts Python P1363 execution vector and rejects reverse purpose substitution", () => {
  const vector = JSON.parse(readFileSync(new URL("./python-execution-ticket-vector.json", import.meta.url), "utf8"));
  assert.deepEqual(verifyExecutionTicket(vector.token, new Map([[vector.expected.kid, vector.publicKey]]), vector.expected, vector.nowMs), vector.expected);
  assert.throws(() => verifyExecutionTicket(vector.token, new Map([[vector.expected.kid, vector.publicKey]]), { ...vector.expected, action: "stage" }, vector.nowMs));
});
test("enforces 60-second limit, not-before boundary, canonical base64 and version", () => {
  const p = { ...payload, notBefore: 1500, expiresAt: 61000 };
  const signed = signExecutionTicket(p, pair.privateKey);
  assert.deepEqual(verifyExecutionTicket(signed, keys, p, 1500), p);
  assert.throws(() => verifyExecutionTicket(signed, keys, p, 1499));
  assert.throws(() => verifyExecutionTicket(signed, keys, p, 61000));
  const parts = signed.split("."); parts[1] += "=";
  assert.throws(() => verifyExecutionTicket(parts.join("."), keys, p, 1500));
  assert.throws(() => verifyExecutionTicket(rawTicket(Buffer.from(JSON.stringify({ ...payload, version: 2 }))), keys, payload, 1500));
  assert.throws(() => verifyExecutionTicket(rawTicket(Buffer.from(JSON.stringify({ ...payload, extra: "x" }))), keys, payload, 1500));
});
