import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import {
  createOpsCliSession,
  createUserSession,
  hashPassword,
  OPS_CLI_TOKEN_HEADER,
  SUPER_ADMIN_ROLE,
} from "../src/lib/auth";
import { POST as loginAi } from "../src/app/api/ops/ai/login/route";
import { GET as whoami } from "../src/app/api/ops/ai/whoami/route";
import { POST as propose } from "../src/app/api/ops/ai/propose/route";
import { POST as decide } from "../src/app/api/ops/ai/reviews/[id]/route";
import { POST as apply } from "../src/app/api/ops/ai/changes/[id]/apply/route";
import { GET as listReviews } from "../src/app/api/ops/ai/reviews/route";

const dbUrl = "file:./ai-ops.db";
process.env.DATABASE_URL = dbUrl;

before(async () => {
  // Belt and braces. This suite drives proposeChange through the real HTTP
  // routes, so `notifyOpsChangeProposed` runs for real. The test-mode guard in
  // notify-feishu suppresses the send, but a regression there must not be able
  // to spawn the machine's authenticated lark-cli and deliver live approval
  // notices for proposals that only exist in this throwaway database.
  const { setCliRunnerForTests } = await import("../src/lib/ops/notify-feishu");
  setCliRunnerForTests(async () => ({ stdout: JSON.stringify({ ok: false, error: { type: "test-double" } }) }));
  // Remove leftovers from a prior crashed run so `db push` always starts from
  // an empty database (Windows may keep the file locked by a lingering
  // Prisma engine; unlink failures are ignored on purpose).
  const { rm } = await import("fs/promises");
  await rm("prisma/ai-ops.db", { force: true }).catch(() => undefined);
  await rm("prisma/ai-ops.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { setCliRunnerForTests } = await import("../src/lib/ops/notify-feishu");
  setCliRunnerForTests(null);
  const { unlink } = await import("fs/promises");
  await unlink("prisma/ai-ops.db").catch(() => undefined);
});

async function seedSuper() {
  const prisma = new PrismaClient();
  const admin = await prisma.adminUser.create({
    data: {
      username: `aiops-${Date.now()}`,
      passwordHash: hashPassword("admin123"),
      role: SUPER_ADMIN_ROLE,
    },
  });
  const uid = `aiops-user-${Date.now()}`;
  await prisma.user.create({
    data: {
      id: uid,
      nickname: "aiops",
      orgName: "lab",
      phone: `139${String(Date.now()).slice(-8)}`,
      wallet: { create: { availableFen: 10_000, frozenFen: 0 } },
    },
  });
  const { token } = await createOpsCliSession(admin.id);
  return { prisma, admin, uid, token };
}

describe("ai-ops triple protection", () => {
  it("rejects non-super login for CLI", async () => {
    const prisma = new PrismaClient();
    const username = `ops-viewer-${Date.now()}`;
    await prisma.adminUser.create({
      data: {
        username,
        passwordHash: hashPassword("admin123"),
        role: "viewer",
      },
    });
    const res = await loginAi(
      new Request("http://localhost/api/ops/ai/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password: "admin123" }),
      }),
    );
    assert.equal(res.status, 403);
    await prisma.$disconnect();
  });

  it("rejects user session on whoami", async () => {
    const prisma = new PrismaClient();
    const uid = `probe-aiops-${Date.now()}`;
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "p",
        orgName: "x",
        phone: `138${String(Date.now()).slice(-8)}`,
        wallet: { create: { availableFen: 100, frozenFen: 0 } },
      },
    });
    const userToken = await createUserSession(uid);
    const res = await whoami(
      new Request("http://localhost/api/ops/ai/whoami", {
        headers: { "x-auth-token": userToken },
      }),
    );
    assert.equal(res.status, 403);
    await prisma.$disconnect();
  });

  it("propose requires reason for sensitive; apply only after approval token", async () => {
    const { prisma, uid, token } = await seedSuper();
    const headers = {
      "Content-Type": "application/json",
      [OPS_CLI_TOKEN_HEADER]: token,
    };

    const bad = await propose(
      new Request("http://localhost/api/ops/ai/propose", {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "wallet.adjust",
          payload: { userId: uid, amountFen: 100, note: "test" },
        }),
      }),
    );
    assert.equal(bad.status, 400);

    const prop = await propose(
      new Request("http://localhost/api/ops/ai/propose", {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "wallet.adjust",
          payload: { userId: uid, amountFen: 100, note: "test adjust" },
          reason: "demo compensation",
        }),
      }),
    );
    assert.equal(prop.status, 201);
    const propJson = await prop.json();
    const changeId = propJson.change.id as string;
    assert.equal(propJson.change.status, "pending");
    assert.equal(propJson.change.track, "sensitive");

    const beforeWallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(beforeWallet.availableFen, 10_000);

    const earlyApply = await apply(
      new Request(`http://localhost/api/ops/ai/changes/${changeId}/apply`, {
        method: "POST",
        headers,
        body: JSON.stringify({ approvalToken: "deadbeef" }),
      }),
      { params: Promise.resolve({ id: changeId }) },
    );
    assert.equal(earlyApply.status, 409);

    const reviews = await listReviews(
      new Request("http://localhost/api/ops/ai/reviews?status=pending", { headers }),
    );
    assert.equal(reviews.status, 200);
    const reviewJson = await reviews.json();
    assert.ok(reviewJson.reviews.some((r: { id: string }) => r.id === changeId));

    const approved = await decide(
      new Request(`http://localhost/api/ops/ai/reviews/${changeId}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ decision: "approve", note: "ok" }),
      }),
      { params: Promise.resolve({ id: changeId }) },
    );
    assert.equal(approved.status, 200);
    const approvedJson = await approved.json();
    assert.equal(approvedJson.change.status, "approved");
    assert.ok(typeof approvedJson.approvalToken === "string");

    const applied = await apply(
      new Request(`http://localhost/api/ops/ai/changes/${changeId}/apply`, {
        method: "POST",
        headers,
        body: JSON.stringify({ approvalToken: approvedJson.approvalToken }),
      }),
      { params: Promise.resolve({ id: changeId }) },
    );
    assert.equal(applied.status, 200);
    const appliedJson = await applied.json();
    assert.equal(appliedJson.change.status, "applied");

    const afterWallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(afterWallet.availableFen, 10_100);

    await prisma.$disconnect();
  });

  it("noop.ping propose→approve→apply without wallet side effects", async () => {
    const { prisma, token } = await seedSuper();
    const headers = {
      "Content-Type": "application/json",
      [OPS_CLI_TOKEN_HEADER]: token,
    };
    const prop = await propose(
      new Request("http://localhost/api/ops/ai/propose", {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "noop.ping", payload: {} }),
      }),
    );
    assert.equal(prop.status, 201);
    const { change } = await prop.json();
    const decided = await decide(
      new Request(`http://localhost/api/ops/ai/reviews/${change.id}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ decision: "approve" }),
      }),
      { params: Promise.resolve({ id: change.id }) },
    );
    // noop is track=propose, still approvable via reviews/[id]
    assert.equal(decided.status, 200);
    const { approvalToken } = await decided.json();
    const applied = await apply(
      new Request(`http://localhost/api/ops/ai/changes/${change.id}/apply`, {
        method: "POST",
        headers,
        body: JSON.stringify({ approvalToken }),
      }),
      { params: Promise.resolve({ id: change.id }) },
    );
    assert.equal(applied.status, 200);
    const json = await applied.json();
    assert.equal(json.result.ping, true);
    await prisma.$disconnect();
  });

  it("lists every notified track, and filters on request", async () => {
    // The Feishu outlet notifies for all tracks, so the console must be able to
    // show them all. Pinning the list to `sensitive` meant a `propose` notice
    // arrived with nothing to look at on the site.
    const { prisma, token } = await seedSuper();
    const headers = {
      "Content-Type": "application/json",
      [OPS_CLI_TOKEN_HEADER]: token,
    };
    const prop = await propose(
      new Request("http://localhost/api/ops/ai/propose", {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "noop.ping", payload: {}, reason: "track visibility" }),
      }),
    );
    assert.equal(prop.status, 201);
    const { change } = await prop.json();
    assert.equal(change.track, "propose");

    const all = await listReviews(new Request("http://localhost/api/ops/ai/reviews?status=pending", { headers }));
    const allJson = await all.json();
    assert.ok(
      allJson.reviews.some((r: { id: string }) => r.id === change.id),
      "a propose-track row must be visible in the default view",
    );

    const onlySensitive = await listReviews(
      new Request("http://localhost/api/ops/ai/reviews?status=pending&track=sensitive", { headers }),
    );
    const sensitiveJson = await onlySensitive.json();
    assert.ok(
      !sensitiveJson.reviews.some((r: { id: string }) => r.id === change.id),
      "track=sensitive must still exclude propose rows",
    );

    const onlyPropose = await listReviews(
      new Request("http://localhost/api/ops/ai/reviews?status=pending&track=propose", { headers }),
    );
    const proposeJson = await onlyPropose.json();
    assert.ok(proposeJson.reviews.some((r: { id: string }) => r.id === change.id));
    await prisma.$disconnect();
  });

  it("filters by status so decided rows stay auditable", async () => {
    // The console used to hard-code status=pending, so an approved row vanished
    // the instant it was decided and nothing recorded what had been approved.
    const { prisma, token } = await seedSuper();
    const headers = {
      "Content-Type": "application/json",
      [OPS_CLI_TOKEN_HEADER]: token,
    };
    const prop = await propose(
      new Request("http://localhost/api/ops/ai/propose", {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "noop.ping", payload: {}, reason: "status filter" }),
      }),
    );
    const { change } = await prop.json();

    const pendingBefore = await (
      await listReviews(new Request("http://localhost/api/ops/ai/reviews?status=pending", { headers }))
    ).json();
    assert.ok(pendingBefore.reviews.some((r: { id: string }) => r.id === change.id));

    const decided = await decide(
      new Request(`http://localhost/api/ops/ai/reviews/${change.id}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ decision: "approve", note: "status filter test" }),
      }),
      { params: Promise.resolve({ id: change.id }) },
    );
    assert.equal(decided.status, 200);

    const pendingAfter = await (
      await listReviews(new Request("http://localhost/api/ops/ai/reviews?status=pending", { headers }))
    ).json();
    assert.ok(
      !pendingAfter.reviews.some((r: { id: string }) => r.id === change.id),
      "an approved row must leave the pending inbox",
    );

    const approved = await (
      await listReviews(new Request("http://localhost/api/ops/ai/reviews?status=approved", { headers }))
    ).json();
    const approvedRow = approved.reviews.find((r: { id: string }) => r.id === change.id);
    assert.ok(approvedRow, "status=approved must surface the decided row");
    assert.equal(approvedRow.status, "approved");

    const every = await (
      await listReviews(new Request("http://localhost/api/ops/ai/reviews?status=all", { headers }))
    ).json();
    assert.ok(every.reviews.some((r: { id: string }) => r.id === change.id));
    await prisma.$disconnect();
  });
});
