import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import {
  createOpsCliSession,
  hashSessionToken,
  hashPassword,
  OPS_CLI_TOKEN_HEADER,
  requireUserId,
  resolveUserId,
} from "../src/lib/auth";
import { GET as getOps } from "../src/app/api/ops/route";
import { GET as getFile } from "../src/app/api/files/[...path]/route";

const dbUrl = "file:./auth-session.db";
process.env.DATABASE_URL = dbUrl;

before(async () => {
  // Explicit cleanup: a Windows-locked unlink in a previous run leaks rows
  // into the next run as unique-constraint failures. Always start empty.
  const { rm } = await import("fs/promises");
  await rm("prisma/auth-session.db", { force: true }).catch(() => undefined);
  await rm("prisma/auth-session.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/auth-session.db").catch(() => undefined);
});

describe("session auth", () => {
  it("hashes tokens opaquely", () => {
    assert.equal(hashSessionToken("abc").length, 64);
    assert.notEqual(hashSessionToken("abc"), "abc");
  });

  it("ignores query userId and empty token", async () => {
    const req = new Request("http://localhost/api/jobs?userId=user-demo");
    assert.equal(await requireUserId(req), null);
    assert.equal(await resolveUserId(req), null);
  });

  it("rejects header user without a matching session token", async () => {
    const req = new Request("http://localhost/api/jobs", {
      headers: { "x-user-id": "user-demo", "x-auth-token": "" },
    });
    assert.equal(await requireUserId(req), null);
  });
});

describe("ops and files", () => {
  it("GET /api/ops is 401 without admin session", async () => {
    const res = await getOps(new Request("http://localhost/api/ops"));
    assert.equal(res.status, 401);
  });

  it("GET /api/ops with a user session is 403", async () => {
    const { createUserSession } = await import("../src/lib/auth");
    const prisma = new PrismaClient();
    await prisma.user.create({
      data: {
        id: "user-ops-probe",
        nickname: "p",
        orgName: "x",
        phone: "13900000021",
        wallet: { create: { availableFen: 100, frozenFen: 0 } },
      },
    });
    const token = await createUserSession("user-ops-probe");
    const res = await getOps(
      new Request("http://localhost/api/ops", { headers: { "x-auth-token": token } }),
    );
    assert.equal(res.status, 403);
    await prisma.$disconnect();
  });

  it("GET /api/ops accepts an active AI-ops admin session", async () => {
    const prisma = new PrismaClient();
    const admin = await prisma.adminUser.create({
      data: {
        username: `ops-cli-${Date.now()}`,
        passwordHash: hashPassword("admin123"),
        role: "super",
      },
    });
    const { token } = await createOpsCliSession(admin.id);
    const res = await getOps(
      new Request("http://localhost/api/ops", {
        headers: { [OPS_CLI_TOKEN_HEADER]: token },
      }),
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.admin, admin.username);
    await prisma.$disconnect();
  });

  it("file GET does not skip prefix for user-demo", async () => {
    const prisma = new PrismaClient();
    const { createUserSession } = await import("../src/lib/auth");
    await prisma.user.create({
      data: {
        id: "user-demo",
        nickname: "demo",
        orgName: "x",
        phone: "13800138000",
        wallet: { create: { availableFen: 100, frozenFen: 0 } },
      },
    });
    const token = await createUserSession("user-demo");
    const res = await getFile(
      new Request("http://localhost/api/files/someone-else/x.txt", {
        headers: { "x-auth-token": token },
      }),
      { params: Promise.resolve({ path: ["someone-else", "x.txt"] }) },
    );
    assert.equal(res.status, 403);
    await prisma.$disconnect();
  });
});
