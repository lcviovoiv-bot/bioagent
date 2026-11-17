import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "bioagent-flags-route-"));
const dbFile = join(root, "owned.sqlite");
const originalUrl = process.env.DATABASE_URL;
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;

type Prisma = typeof import("../src/lib/db").prisma;
let prisma: Prisma;
let getFlags: typeof import("../src/app/api/flags/route").GET;
let createSession: typeof import("../src/lib/auth").createUserSession;

const fixture = JSON.parse(
  readFileSync(resolve("tests/fixtures/biomni-v2-flags-20261117.json"), "utf8"),
) as {
  flags: Record<string, { key: string; value: unknown; reason: string }>;
  evaluated_at: string;
};

before(async () => {
  execSync('node node_modules/prisma/build/index.js db push --skip-generate --accept-data-loss', {
    env: process.env,
    stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ GET: getFlags } = await import("../src/app/api/flags/route"));
  ({ createUserSession: createSession } = await import("../src/lib/auth"));
});

after(async () => {
  try {
    await prisma.$disconnect();
  } catch {
    // before() may have failed before prisma initialised.
  }
  if (originalUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalUrl;
  rmSync(root, { recursive: true, force: true });
});

test("GET /api/flags requires a session, like upstream 401s", async () => {
  const res = await getFlags(new Request("http://localhost/api/flags"));
  assert.equal(res.status, 401);
});

test("GET /api/flags serves exactly the frozen 27 keys with values and reasons", async () => {
  const user = await prisma.user.create({
    data: { id: "flag-user", phone: "13900000001", nickname: "flags", orgName: "", passwordHash: "" },
  });
  const token = await createSession(user.id);
  const res = await getFlags(
    new Request("http://localhost/api/flags", { headers: { "x-auth-token": token } }),
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    flags: Record<string, { key: string; value: unknown; reason: string }>;
    evaluated_at: string;
  };
  assert.deepEqual(Object.keys(body.flags).sort(), Object.keys(fixture.flags).sort());
  for (const [key, entry] of Object.entries(body.flags)) {
    assert.equal(entry.key, key);
    assert.equal(entry.value, fixture.flags[key].value, `value mismatch for ${key}`);
    assert.equal(entry.reason, fixture.flags[key].reason, `reason mismatch for ${key}`);
  }
  assert.ok(!Number.isNaN(Date.parse(body.evaluated_at)));
  assert.equal(res.headers.get("cache-control"), "private, no-store");
});

test("PlatformConfig(flags) overrides win and mark the key configured; foreign keys never leak", async () => {
  await prisma.platformConfig.create({
    data: {
      namespace: "flags",
      key: "agent-swarm",
      valueJson: "true",
      version: 1,
      updatedByAdminId: "synthetic-test",
    },
  });
  await prisma.platformConfig.create({
    data: {
      namespace: "flags",
      key: "agent-runs.admission.global",
      valueJson: JSON.stringify({ enabled: true }),
      version: 1,
      updatedByAdminId: "synthetic-test",
    },
  });
  const user = await prisma.user.findUniqueOrThrow({ where: { id: "flag-user" } });
  const token = await createSession(user.id);
  const res = await getFlags(
    new Request("http://localhost/api/flags", { headers: { "x-auth-token": token } }),
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    flags: Record<string, { key: string; value: unknown; reason: string }>;
  };
  assert.equal(body.flags["agent-swarm"].value, true);
  assert.equal(body.flags["agent-swarm"].reason, "configured");
  assert.equal(body.flags["prepaid-credits"].reason, "evaluated");
  assert.ok(!("agent-runs.admission.global" in body.flags), "run-admission policy must not leak");
  assert.equal(Object.keys(body.flags).length, 27);
});
