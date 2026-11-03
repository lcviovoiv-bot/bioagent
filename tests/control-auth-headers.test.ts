import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { proxyAuthLogin, proxyAuthRegister, proxyAuthPasswordReset } from "../src/lib/control/handlers";

test("dedicated auth proxies attach only server credentials and fail closed", async () => {
  const previous = { url: process.env.BIOGENIUS_CONTROL_URL, token: process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN };
  const seen: { path: string; service: string; body: string }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    seen.push({ path: req.url || "", service: String(req.headers["x-biogenius-service-token"] || ""), body: Buffer.concat(chunks).toString() });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(req.url === "/v1/auth/password-reset" ? '{"ok":true}' : '{"user":{"id":"fixture","phone":"13900009999","displayName":"fixture"}}');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  process.env.BIOGENIUS_CONTROL_URL = `http://127.0.0.1:${address.port}`;
  const body = JSON.stringify({ phone: "13900009999", password: "synthetic-password" });
  const request = () => new Request("http://localhost/api/auth/test", { method: "POST", headers: { "X-Biogenius-Service-Token": "forged-client-value" }, body });
  try {
    delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
    assert.equal((await proxyAuthRegister(request(), body)).status, 503);
    assert.equal((await proxyAuthPasswordReset(request(), body)).status, 503);
    assert.equal(seen.length, 0);
    process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "synthetic-server-value";
    for (const proxy of [proxyAuthRegister, proxyAuthPasswordReset]) {
      const response = await proxy(request(), body);
      assert.equal(response.status, 200);
      assert.equal(seen.at(-1)?.service, "synthetic-server-value");
      assert.equal(seen.at(-1)?.body, body);
      assert.equal(response.headers.has("X-Biogenius-Service-Token"), false);
      assert.equal((await response.text()).includes("synthetic-server-value"), false);
    }
    assert.equal((await proxyAuthLogin(request(), body)).status, 200);
    assert.equal(seen.at(-1)?.service, "");
    assert.deepEqual(seen.map(hit => hit.path), ["/v1/auth/register", "/v1/auth/password-reset", "/v1/auth/login"]);
  } finally {
    if (previous.url === undefined) delete process.env.BIOGENIUS_CONTROL_URL; else process.env.BIOGENIUS_CONTROL_URL = previous.url;
    if (previous.token === undefined) delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN; else process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = previous.token;
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
