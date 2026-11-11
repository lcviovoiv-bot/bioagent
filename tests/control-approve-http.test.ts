import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const dbDir = mkdtempSync(join(tmpdir(), "biogenius-approve-http-"));
const dbFile = join(dbDir, "approve-http.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "mock";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.PAYMENT_SANDBOX = "1";

const hits: string[] = [];

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await rm(dbDir, { recursive: true, force: true });
});

describe("flag-on HTTP approve", () => {
  it("keeps both legacy admission calls out of HTTP approval", () => {
    const route = readFileSync(new URL("../src/app/api/plans/[id]/confirm/route.ts", import.meta.url), "utf8");
    assert.equal(route.split('from "@/lib/db"').length - 1, 1);
    assert.doesNotMatch(route, /proxyPlanConfirm/);
    assert.doesNotMatch(route, /confirmAndSubmit/);
  });

  it("links a Go phone without copying password or wallet and refuses legacy admission", async () => {
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString("utf8");
      const url = req.url || "";
      hits.push(`${req.method} ${url}`);
      if (url === "/v1/me" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ user: { id: "go-user", phone: "13900007701", displayName: "联调" } }));
        return;
      }
      if (url === "/v1/wallet/freeze" && req.method === "POST") {
        const parsed = JSON.parse(body) as { jobId: string };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: `go-${parsed.jobId}`, jobId: parsed.jobId, status: "running", frozenFen: 500 }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found", url }));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    const port = addr && typeof addr === "object" ? addr.port : 0;
    const prevUrl = process.env.BIOGENIUS_CONTROL_URL;
    const prevFlag = process.env.BIOGENIUS_CONTROL_PROXY;
    process.env.BIOGENIUS_CONTROL_URL = `http://127.0.0.1:${port}`;
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    process.env.HPC_ADAPTER = "mock";
    try {
      const { POST: lock } = await import("../src/app/api/plans/[id]/lock/route");
      const { POST: confirm } = await import("../src/app/api/plans/[id]/confirm/route");
      const { createDraftPlan } = await import("../src/lib/hpc/jobs");
      const { lockChatPlan } = await import("../src/lib/plan/lock");
      const prisma = new PrismaClient();
      const cookie = { cookie: "zs_session=go-sess" };
      const lockedMissing = await lock(
        new Request("http://localhost/api/plans/plan_missing/lock", { method: "POST", headers: cookie }),
        { params: Promise.resolve({ id: "plan_missing" }) },
      );
      assert.equal(lockedMissing.status, 404);
      const linked = await prisma.user.findFirstOrThrow({ where: { phone: "13900007701" } });
      assert.equal(linked.passwordHash, "");
      assert.equal(linked.id, "go_13900007701");
      assert.equal(await prisma.userWallet.count({ where: { userId: linked.id } }), 0);
      const again = await lock(
        new Request("http://localhost/api/plans/plan_missing/lock", { method: "POST", headers: cookie }),
        { params: Promise.resolve({ id: "plan_missing" }) },
      );
      assert.equal(again.status, 404);
      assert.equal(await prisma.user.count({ where: { phone: "13900007701" } }), 1);
      assert.equal(await prisma.userWallet.count({ where: { userId: linked.id } }), 0);

      const project = await prisma.project.create({ data: { userId: linked.id, name: "p" } });
      const draft = await createDraftPlan({
        userId: linked.id,
        projectId: project.id,
        pipelineId: "plot-agent-v1",
        sampleCount: 1,
      });
      await lockChatPlan(draft.id, linked.id);
      hits.length = 0;
      const res = await confirm(
        new Request(`http://localhost/api/plans/${draft.id}/confirm`, {
          method: "POST",
          headers: { ...cookie, "content-type": "application/json" },
          body: JSON.stringify({ useDemoData: true }),
        }),
        { params: Promise.resolve({ id: draft.id }) },
      );
      assert.equal(res.status, 410, await res.clone().text());
      assert.equal((await res.json()).error, "sku_track_removed");
      assert.equal(hits.some((hit) => hit === "POST /v1/wallet/freeze"), false);
      assert.equal(hits.some((hit) => hit.includes("/v1/plans/")), false);
      assert.equal(await prisma.userWallet.count({ where: { userId: linked.id } }), 0);
      assert.equal(await prisma.job.count({ where: { userId: linked.id } }), 0);
      assert.equal(await prisma.taskBill.count({ where: { userId: linked.id } }), 0);

      const { POST: createPay } = await import("../src/app/api/payments/route");
      const checkout = await createPay(
        new Request("http://localhost/api/payments", {
          method: "POST",
          headers: { ...cookie, "content-type": "application/json" },
          body: JSON.stringify({ channel: "wechat", amountFen: 1000 }),
        }),
      );
      assert.equal(checkout.status, 503, await checkout.clone().text());
      assert.equal(await prisma.paymentOrder.count({ where: { userId: linked.id } }), 0);
      assert.equal(await prisma.userWallet.count({ where: { userId: linked.id } }), 0);
      await prisma.$disconnect();
    } finally {
      if (prevUrl === undefined) delete process.env.BIOGENIUS_CONTROL_URL;
      else process.env.BIOGENIUS_CONTROL_URL = prevUrl;
      if (prevFlag === undefined) delete process.env.BIOGENIUS_CONTROL_PROXY;
      else process.env.BIOGENIUS_CONTROL_PROXY = prevFlag;
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
