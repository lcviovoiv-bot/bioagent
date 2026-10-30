import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { crc32c, createGoogleRestTransport, createWifKmsSigner, type GoogleRequest, type GoogleTransport, type WifKmsConfig } from "../src/lib/agent/runtime/a1-gcp-kms-signer";
import { signKmsReceipt, verifyKmsReceipt, type KmsReceiptPayload } from "../src/lib/agent/runtime/a1-kms-receipt";

const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pem = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
const kid = "projects/test/locations/asia-east1/keyRings/test/cryptoKeys/receipt/cryptoKeyVersions/1";
const time = Date.parse("2026-10-30T00:00:00.000Z");
const config: WifKmsConfig = { keyVersion: kid, publicKeyPem: pem,
  stsAudience: "//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/preprod/providers/runtime",
  oidcIssuer: "https://identity.example.test", oidcAudience: "https://iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/preprod/providers/runtime",
  oidcSubject: "broker-preprod-runtime" };
const input = Buffer.from("bga1k1.offline-fixture");
const access = { access_token: "fixture-access-token", token_type: "Bearer", issued_token_type: "urn:ietf:params:oauth:token-type:access_token", expires_in: 300 };
function token(changes = {}, header = {}) {
  const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  return `${encode({ alg: "RS256", kid: "fixture", ...header })}.${encode({ iss: config.oidcIssuer, aud: config.oidcAudience,
    sub: config.oidcSubject, iat: time / 1000, exp: time / 1000 + 300, ...changes })}.${Buffer.from("offline-not-an-authenticated-JWT").toString("base64url")}`;
}
function harness(options: { subject?: string; sts?: Record<string, unknown>; kms?: Record<string, unknown>; data?: Buffer; transport?: GoogleTransport; cfg?: WifKmsConfig } = {}) {
  const calls: GoogleRequest[] = [];
  const data = options.data ?? input;
  const signature = sign("sha256", data, pair.privateKey);
  const transport: GoogleTransport = options.transport ?? (async r => {
    calls.push(r);
    assert.equal(r.redirect, "error");
    if (r.url === "https://sts.googleapis.com/v1/token") {
      const body = new URLSearchParams(r.body);
      assert.equal(r.headers.Authorization, undefined);
      assert.equal(body.get("audience"), config.stsAudience);
      assert.notEqual(body.get("audience"), config.oidcAudience);
      assert.equal(body.get("subject_token_type"), "urn:ietf:params:oauth:token-type:jwt");
      return { status: 200, body: JSON.stringify({ ...access, ...options.sts }) };
    }
    assert.equal(r.url, `https://cloudkms.googleapis.com/v1/${kid}:asymmetricSign`);
    assert.equal(r.headers.Authorization, `Bearer ${access.access_token}`);
    const body = JSON.parse(r.body);
    const digest = createHash("sha256").update(data).digest();
    assert.deepEqual(body, { digest: { sha256: digest.toString("base64") }, digestCrc32c: String(crc32c(digest)) });
    return { status: 200, body: JSON.stringify({ name: kid, verifiedDigestCrc32c: true,
      signature: signature.toString("base64"), signatureCrc32c: String(crc32c(signature)), ...options.kms }) };
  });
  return { calls, signer: createWifKmsSigner(options.cfg ?? config, { subjectToken: async () => options.subject ?? token(), transport, now: () => time }) };
}
const refused = async (f: () => Promise<unknown>) => assert.rejects(f, { message: "a1_gcp_kms_signing_failed" });

test("CRC32C has standard Castagnoli oracle", () => {
  assert.equal(crc32c(Buffer.from("123456789")), 0xe3069283);
  assert.equal(crc32c(Buffer.alloc(0)), 0);
});
test("exchanges token then hashes exactly once and verifies pinned KMS signature", async () => {
  const h = harness();
  const result = await h.signer(input);
  assert.ok(result.length > 0);
  assert.equal(h.calls.length, 2);
});
test("bridges to bga1k1 without altering the existing receipt protocol", async () => {
  const payload: KmsReceiptPayload = { schemaVersion: 2, kid, alg: "ES256", runId: "run-1", revisionId: "revision-1",
    policyHash: "a".repeat(64), model: "model-1", configVersion: 1, provider: "provider-1", region: "region-1", locked: true,
    organizationId: "org-1", credentialScope: "model:chat", issuedAt: new Date(time).toISOString(),
    validUntil: new Date(time + 60000).toISOString(), receiptId: "receipt-1" };
  const data = Buffer.from(`bga1k1.${Buffer.from(JSON.stringify(payload)).toString("base64url")}`);
  const h = harness({ data });
  const receipt = await signKmsReceipt(payload, kid, h.signer);
  assert.deepEqual(verifyKmsReceipt(receipt, payload, new Map([[kid, { pem, status: "active" }]]), new Date(time)), payload);
});
test("rejects mismatched identities, audience confusion and invalid lifetimes before STS", async () => {
  for (const changes of [{ iss: "https://other.test" }, { sub: "admin" }, { aud: config.stsAudience },
    { exp: time / 1000 }, { iat: time / 1000 + 1 }, { exp: time / 1000 + 601 }, { nbf: time / 1000 + 1 }]) {
    const h = harness({ subject: token(changes) }); await refused(() => h.signer(input)); assert.equal(h.calls.length, 0);
  }
  for (const subject of [token({}, { alg: "none" }), "not.jwt", "A".repeat(16385)]) {
    const h = harness({ subject }); await refused(() => h.signer(input)); assert.equal(h.calls.length, 0);
  }
});
test("STS refusals and malformed access tokens never reach KMS", async () => {
  for (const sts of [{ token_type: "Basic" }, { issued_token_type: "jwt" }, { expires_in: 0 }, { expires_in: 3601 },
    { access_token: "injected\r\nHeader: secret" }, { access_token: "" }]) {
    const h = harness({ sts }); await refused(() => h.signer(input)); assert.equal(h.calls.length, 1);
  }
  let calls = 0;
  for (const status of [302, 400, 401, 403, 500]) {
    const h = harness({ transport: async () => { calls++; return { status, body: "secret upstream error" }; } });
    await refused(() => h.signer(input));
  }
  assert.equal(calls, 5);
});
test("rejects KMS wrong version, missing integrity and corrupt signatures", async () => {
  for (const kms of [{ name: kid.replace(/1$/, "2") }, { verifiedDigestCrc32c: false },
    { signatureCrc32c: "-1" }, { signatureCrc32c: "0" }, { signature: "!!!!" }, { signature: "A".repeat(685) }]) {
    await refused(() => harness({ kms }).signer(input));
  }
  const bad = sign("sha256", Buffer.from("other data"), pair.privateKey);
  await refused(() => harness({ kms: { signature: bad.toString("base64"), signatureCrc32c: String(crc32c(bad)) } }).signer(input));
});
test("refuses malformed JSON and bounded responses without exposing transport messages", async () => {
  for (const body of ["not-json SECRET", "[]", "null", " ".repeat(32769)]) {
    await refused(() => harness({ transport: async () => ({ status: 200, body }) }).signer(input));
  }
  await refused(() => harness({ transport: async () => { throw new Error("TOKEN SECRET"); } }).signer(input));
});
test("freezes config and input before waiting for identity", async () => {
  const cfg = { ...config };
  const data = Buffer.from(input);
  const adapter = createWifKmsSigner(cfg, { now: () => time, transport: async r => {
    // Use a separate valid harness's response contract.
    if (r.url.endsWith("/token")) return { status: 200, body: JSON.stringify(access) };
    assert.equal(r.url, `https://cloudkms.googleapis.com/v1/${kid}:asymmetricSign`);
    assert.equal(JSON.parse(r.body).digest.sha256, createHash("sha256").update(input).digest("base64"));
    const sig = sign("sha256", input, pair.privateKey);
    return { status: 200, body: JSON.stringify({ name: kid, verifiedDigestCrc32c: true, signature: sig.toString("base64"), signatureCrc32c: String(crc32c(sig)) }) };
  }, subjectToken: async () => { cfg.keyVersion = "evil"; cfg.oidcSubject = "evil"; data.fill(0); return token(); } });
  assert.ok((await adapter(data)).length);
});
test("one deadline bounds a hung source and prevents late downstream requests", async () => {
  let resolve!: (value: string) => void;
  let calls = 0;
  const signer = createWifKmsSigner({ ...config, timeoutMs: 10 }, { now: () => time,
    subjectToken: () => new Promise(r => { resolve = r; }), transport: async () => { calls++; return { status: 500, body: "" }; } });
  await refused(() => signer(input));
  resolve(token());
  await new Promise(r => setImmediate(r));
  assert.equal(calls, 0);
});
test("one deadline bounds transports even when they ignore AbortSignal", async () => {
  let signal: AbortSignal | undefined;
  const signer = createWifKmsSigner({ ...config, timeoutMs: 10 }, { now: () => time, subjectToken: async () => token(),
    transport: async r => { signal = r.signal; return new Promise(() => {}); } });
  await refused(() => signer(input));
  assert.equal(signal?.aborted, true);
});
test("invalid key, issuer, audience or clock fails closed", async () => {
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  for (const cfg of [{ ...config, publicKeyPem: rsa.publicKey.export({ type: "spki", format: "pem" }).toString() },
    { ...config, oidcIssuer: "http://identity.test" }, { ...config, stsAudience: config.oidcAudience },
    { ...config, keyVersion: kid + "/../2" }, { ...config, timeoutMs: NaN }]) {
    assert.throws(() => harness({ cfg }), /a1_gcp_kms_config_invalid/);
  }
  let called = false;
  const signer = createWifKmsSigner(config, { now: () => NaN, subjectToken: async () => { called = true; return token(); }, transport: async () => ({ status: 500, body: "" }) });
  await refused(() => signer(input)); assert.equal(called, false);
});
test("REST transport enforces fixed origins, redirect refusal and streaming cap", async () => {
  let observed: RequestInit | undefined;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({ pull(c) { c.enqueue(new Uint8Array(33000)); }, cancel() { cancelled = true; } });
  const transport = createGoogleRestTransport((async (_url, options) => { observed = options; return new Response(stream, { status: 200 }); }) as typeof fetch);
  const request: GoogleRequest = { url: "https://sts.googleapis.com/v1/token", method: "POST", headers: {}, body: "fixture", signal: new AbortController().signal, redirect: "error", maxResponseBytes: 32768 };
  await assert.rejects(() => transport(request), /response_invalid/);
  assert.equal(observed?.redirect, "error"); assert.equal(observed?.credentials, "omit"); assert.equal(cancelled, true);
  await assert.rejects(() => transport({ ...request, url: "https://attacker.test" }), /endpoint_invalid/);
  const redirect = createGoogleRestTransport((async () => new Response("secret", { status: 302 })) as typeof fetch);
  assert.deepEqual(await redirect(request), { status: 302, body: "" });
});


test("elapsed deadline stops downstream work even when the event loop delays the timer", async () => {
  let calls = 0;
  const signer = createWifKmsSigner({ ...config, timeoutMs: 5 }, { now: () => time,
    subjectToken: async () => { const end = performance.now() + 15; while (performance.now() < end) { /* emulate a blocking source */ } return token(); },
    transport: async () => { calls++; return { status: 500, body: "" }; } });
  await refused(() => signer(input)); assert.equal(calls, 0);
});
