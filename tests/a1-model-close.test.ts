import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { closeModelLedger, diffModelUsage, modelCloseConfig, modelCloseEventPayload, readModelUsage, type ModelCloseConfig, type ModelUsage } from "../src/lib/agent/runtime/a1-model-close";

const token = "a1-controller-token-at-least-32-bytes-long";
const config: ModelCloseConfig = { baseUrl: "", controllerToken: token, timeoutMs: 1_000 };

let server: ReturnType<typeof createServer>;
let handler: (req: IncomingMessage, res: ServerResponse) => void = (_req, res) => { res.writeHead(200).end("{}"); };
const seen: Array<{ method?: string; url?: string; auth?: string }> = [];

before(async () => {
  server = createServer((req, res) => { seen.push({ method: req.method, url: req.url, auth: req.headers.authorization }); handler(req, res); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  config.baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const usage: ModelUsage = {
  model: "deepseek-chat", maxCostMicrofen: 100_000, committedCostMicrofen: 12_345,
  reservedCostMicrofen: 0, calls: 3, runClosed: true, reconciliationReady: true,
};

test("close and usage stay off unless the flag, broker URL and controller token are set", () => {
  assert.equal(modelCloseConfig({}), null);
  assert.equal(modelCloseConfig({ BIOGENIUS_A1_MODEL_CLOSE: "1" }), null);
  assert.equal(modelCloseConfig({ BIOGENIUS_A1_MODEL_CLOSE: "1", BIOGENIUS_A1_MODEL_BROKER_URL: config.baseUrl }), null);
  assert.equal(modelCloseConfig({ BIOGENIUS_A1_MODEL_CLOSE: "1", BIOGENIUS_A1_MODEL_BROKER_URL: config.baseUrl, BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN: "short" }), null);
  assert.equal(modelCloseConfig({ BIOGENIUS_A1_MODEL_CLOSE: "0", BIOGENIUS_A1_MODEL_BROKER_URL: config.baseUrl, BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN: token }), null);
  const enabled = modelCloseConfig({ BIOGENIUS_A1_MODEL_CLOSE: "1", BIOGENIUS_A1_MODEL_BROKER_URL: `${config.baseUrl}/`, BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN: token });
  assert.ok(enabled);
  assert.equal(enabled.baseUrl, config.baseUrl);
});

test("closing twice is a no-op for the caller and posts the controller token", async () => {
  seen.length = 0;
  handler = (_req, res) => { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ closed: true })); };
  assert.deepEqual(await closeModelLedger({ runId: "run-1", revision: 2 }, config), { ok: true });
  assert.deepEqual(await closeModelLedger({ runId: "run-1", revision: 2 }, config), { ok: true });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].url, "/v1/approved-runs/run-1/revisions/2/close");
  assert.equal(seen[0].auth, `Bearer ${token}`);
});

test("a refused close is reported as a code and never throws", async () => {
  handler = (_req, res) => { res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: "ledger_run_unresolved" })); };
  assert.deepEqual(await closeModelLedger({ runId: "run-1", revision: 2 }, config), { ok: false, code: "model_close_http_409" });
});

test("an unreachable broker is a code, not an exception", async () => {
  const closed = await closeModelLedger({ runId: "run-1", revision: 2 }, { ...config, baseUrl: "http://127.0.0.1:9", timeoutMs: 300 });
  assert.deepEqual(closed, { ok: false, code: "model_close_unavailable" });
});

test("reads the controller usage snapshot and rejects anything malformed", async () => {
  handler = (_req, res) => { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
    schema: 1, runId: "run-1", revision: "2", model: usage.model, rateVersion: "v1",
    maxCostMicrofen: usage.maxCostMicrofen, committedCostMicrofen: usage.committedCostMicrofen,
    reservedCostMicrofen: usage.reservedCostMicrofen, calls: usage.calls, runClosed: true, reconciliationReady: true,
  })); };
  const read = await readModelUsage({ runId: "run-1", revision: 2 }, config);
  assert.equal(read.ok, true);
  if (read.ok) assert.deepEqual(read.usage, usage);

  handler = (_req, res) => { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ committedCostMicrofen: "12" })); };
  assert.deepEqual(await readModelUsage({ runId: "run-1", revision: 2 }, config), { ok: false, code: "model_usage_invalid" });

  handler = (_req, res) => { res.writeHead(503).end(); };
  assert.deepEqual(await readModelUsage({ runId: "run-1", revision: 2 }, config), { ok: false, code: "model_usage_http_503" });
});

test("the usage difference compares fen against microfen without adjusting either", () => {
  const matching = diffModelUsage(13, { ...usage, committedCostMicrofen: 12_001 });
  assert.equal(matching.ledgerFen, 13);
  assert.equal(matching.diffFen, 0);
  assert.equal(matching.reconciled, true);

  const short = diffModelUsage(10, { ...usage, committedCostMicrofen: 12_345 });
  assert.equal(short.ledgerFen, 13);
  assert.equal(short.diffFen, 3);
  assert.equal(short.reconciled, false);

  const unresolved = diffModelUsage(0, { ...usage, reservedCostMicrofen: 500, reconciliationReady: false });
  assert.equal(unresolved.reconciled, false);
  assert.equal(unresolved.reservedMicrofen, 500);
});
test("the close event carries the usage snapshot that makes the run verifiable", () => {
  const payload = modelCloseEventPayload("completed", 2, { ok: true }, { ok: true, usage });
  assert.equal(payload.closed, true);
  assert.equal(payload.revision, 2);
  assert.deepEqual(payload.usage, usage);
  assert.equal(payload.usage?.calls, 3);
  assert.equal(payload.usage?.committedCostMicrofen, 12_345);
});

test("a closed ledger with an unreadable snapshot records the reason instead of inventing usage", () => {
  const payload = modelCloseEventPayload("failed", 2, { ok: true }, { ok: false, code: "model_usage_http_503" });
  assert.equal(payload.closed, true);
  assert.equal(payload.usage, undefined);
  assert.equal(payload.usageUnavailable, "model_usage_http_503");
});

test("a refused close never reports usage", () => {
  const payload = modelCloseEventPayload("completed", 2, { ok: false, code: "model_close_http_409" }, { ok: true, usage });
  assert.equal(payload.closed, false);
  assert.equal(payload.code, "model_close_http_409");
  assert.equal(payload.usage, undefined);
});