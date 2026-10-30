import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  assertRegistrationNotRevoked,
  readRegistrationEvidence,
  signRegistrationReceipt,
  type RegistrationEvidence,
  type RegistrationReceiptPayload,
} from "../src/lib/agent/runtime/a1-model-registration";

const secret = "a1-test-revocation-secret-at-least-32-bytes";
const binding = { runId: "11111111-1111-4111-8111-111111111111", revisionId: "rev_1", policyHash: "a".repeat(64) };
const payload: RegistrationReceiptPayload = {
  schemaVersion: 1,
  ...binding,
  model: "deepseek-chat",
  configVersion: 3,
  issuedAt: "2026-10-30T00:00:00.000Z",
  validUntil: "2099-01-01T00:00:00.000Z",
  receiptId: "receipt_1",
};
const evidence = (over: Partial<RegistrationEvidence> = {}): RegistrationEvidence => ({
  receipt: signRegistrationReceipt(payload, secret),
  secret,
  revokedReceiptIds: new Set<string>(),
  ...over,
});

let server: ReturnType<typeof createServer>;
let base = "";
let handler: (req: IncomingMessage, res: ServerResponse) => void = (_req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); };

before(async () => {
  server = createServer((req, res) => handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1/model-registrations/revocation`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("refuses a receipt id the static list withdraws", async () => {
  await assert.rejects(
    assertRegistrationNotRevoked(payload, evidence({ revokedReceiptIds: new Set([payload.receiptId]) })),
    /a1_model_registration_receipt_revoked/,
  );
});

test("allows a static list that does not name this receipt", async () => {
  await assertRegistrationNotRevoked(payload, evidence({ revokedReceiptIds: new Set(["receipt_other"]) }));
});

test("asks the broker with the full binding and the bearer token", async () => {
  let captured: { authorization?: string; body?: unknown } = {};
  handler = async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk as Uint8Array));
    captured = { authorization: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ revoked: false }));
  };
  await assertRegistrationNotRevoked(payload, evidence({ revocationUrl: base, revocationToken: "broker-token" }));
  assert.equal(captured.authorization, "Bearer broker-token");
  assert.deepEqual(captured.body, {
    receiptId: payload.receiptId, runId: payload.runId, revisionId: payload.revisionId, policyHash: payload.policyHash,
  });
});

test("refuses when the broker says the registration was revoked", async () => {
  handler = (_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ revoked: true }));
  };
  await assert.rejects(
    assertRegistrationNotRevoked(payload, evidence({ revocationUrl: base })),
    /a1_model_registration_receipt_revoked/,
  );
});

test("refuses broker answers it cannot prove are live", async () => {
  for (const answer of [
    (_req: IncomingMessage, res: ServerResponse) => { res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ revoked: false })); },
    (_req: IncomingMessage, res: ServerResponse) => { res.writeHead(200, { "content-type": "application/json" }); res.end("{not json"); },
    (_req: IncomingMessage, res: ServerResponse) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({})); },
    (_req: IncomingMessage, res: ServerResponse) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ revoked: "false" })); },
    (_req: IncomingMessage, res: ServerResponse) => { res.writeHead(204, {}); res.end(); },
  ]) {
    handler = answer;
    await assert.rejects(
      assertRegistrationNotRevoked(payload, evidence({ revocationUrl: base })),
      /a1_model_registration_revocation_unavailable/,
    );
  }
});

test("refuses when the broker does not answer inside the window", async () => {
  handler = () => { /* never responds */ };
  const started = Date.now();
  await assert.rejects(
    assertRegistrationNotRevoked(payload, evidence({ revocationUrl: base })),
    /a1_model_registration_revocation_unavailable/,
  );
  assert.ok(Date.now() - started >= 2_900, "the abort must wait for the full revocation window");
});

test("a configured receipt without any revocation source stays blocked", () => {
  const configured = {
    BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT: evidence().receipt,
    BIOGENIUS_A1_MODEL_REGISTRATION_SECRET: secret,
  };
  assert.equal(readRegistrationEvidence(configured), null);
  assert.equal(readRegistrationEvidence({ ...configured, BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS: "  " }), null);
  assert.equal(readRegistrationEvidence({ ...configured, BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS: "[]" }), null);
  assert.equal(readRegistrationEvidence({ ...configured, BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL: "not-a-url" }), null);
  assert.equal(readRegistrationEvidence({ ...configured, BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL: "ftp://broker.test/revoke" }), null);
  assert.equal(readRegistrationEvidence({ ...configured, BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL: "http://broker.test/revoke" }), null);
  const https = readRegistrationEvidence({ ...configured, BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL: "https://broker.test/revoke" });
  assert.ok(https);
  assert.equal(https.revocationUrl, "https://broker.test/revoke");
  assert.equal(readRegistrationEvidence({ ...configured, BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS: "[\"ok\",1]" }), null);
});

test("withdrawal sources parse from a comma list, a JSON array or a URL", () => {
  const configured = {
    BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT: evidence().receipt,
    BIOGENIUS_A1_MODEL_REGISTRATION_SECRET: secret,
  };
  const list = readRegistrationEvidence({ ...configured, BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS: "receipt_a, receipt_b" });
  assert.deepEqual(list === null ? null : [...list.revokedReceiptIds], ["receipt_a", "receipt_b"]);
  const json = readRegistrationEvidence({ ...configured, BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS: "[\"receipt_a\"]" });
  assert.deepEqual(json === null ? null : [...json.revokedReceiptIds], ["receipt_a"]);
  const url = readRegistrationEvidence({ ...configured, BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL: base, BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_TOKEN: " broker-token " });
  assert.ok(url);
  assert.equal(url.revocationUrl, base);
  assert.equal(url.revocationToken, "broker-token");
  assert.equal(url.revokedReceiptIds.size, 0);
});
