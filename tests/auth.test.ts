// Must stay first: `src/lib/db` reads DATABASE_URL once at module evaluation and
// caches the client on globalThis. A `file:./…` URL assigned below the imports
// resolves into `prisma/` and, worse, lands *after* the app already connected to
// `.env`'s dev.db — the fixture would write one database and the routes read another.
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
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

const dbUrl = ownedDbUrl;

before(async () => {
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { rm } = await import("fs/promises");
  await rm(ownedDbDir, { recursive: true, force: true }).catch(() => undefined);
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

describe("ops login never falls back to a built-in account", () => {
  /** Create the seeded `admin` account, so a fallback would actually succeed. */
  async function seedBuiltinAdmin() {
    const prisma = new PrismaClient();
    await prisma.adminUser.upsert({
      where: { username: "admin" },
      update: { active: true },
      create: { username: "admin", passwordHash: hashPassword("admin123"), role: "super" },
    });
    return prisma;
  }

  it("rejects a blank username instead of authenticating as admin", async () => {
    // Regression: the route used `body.username || DEMO_ADMIN_USER`, so omitting
    // the field logged you in as the built-in admin. The password here is
    // correct on purpose — only the missing username may refuse the request.
    const { POST: opsLogin } = await import("../src/app/api/ops/login/route");
    const prisma = await seedBuiltinAdmin();

    const res = await opsLogin(
      new Request("http://localhost/api/ops/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "admin123" }),
      }),
    );
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, "username_required");
    await prisma.$disconnect();
  });

  it("treats a whitespace-only username as blank", async () => {
    const { POST: opsLogin } = await import("../src/app/api/ops/login/route");
    const prisma = await seedBuiltinAdmin();

    const res = await opsLogin(
      new Request("http://localhost/api/ops/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "   ", password: "admin123" }),
      }),
    );
    assert.equal(res.status, 400);
    await prisma.$disconnect();
  });

  it("applies the same rule to the AI-ops CLI login", async () => {
    const { POST: aiLogin } = await import("../src/app/api/ops/ai/login/route");
    const prisma = await seedBuiltinAdmin();

    const res = await aiLogin(
      new Request("http://localhost/api/ops/ai/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "admin123" }),
      }),
    );
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, "username_required");
    await prisma.$disconnect();
  });

  it("still authenticates when the username is given explicitly", async () => {
    const { POST: opsLogin } = await import("../src/app/api/ops/login/route");
    const prisma = await seedBuiltinAdmin();

    const res = await opsLogin(
      new Request("http://localhost/api/ops/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "admin", password: "admin123" }),
      }),
    );
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { username: string }).username, "admin");
    await prisma.$disconnect();
  });

  it("does not pre-fill the admin login form with a username", async () => {
    // The old /ops form shipped `useState("admin")`, which handed the built-in
    // username to anyone opening the page. The single admin login screen now
    // lives in components/admin/admin-login.tsx; pin that its fields start empty.
    const { readFileSync } = await import("fs");
    const src = readFileSync("src/components/admin/admin-login.tsx", "utf8");
    assert.doesNotMatch(src, /useState\(\s*["'`]admin["'`]\s*\)/);
    assert.match(src, /const \[username, setUsername\] = useState\(""\)/);
    assert.match(src, /const \[password, setPassword\] = useState\(""\)/);
  });
});
