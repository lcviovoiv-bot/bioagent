import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

const dbUrl = "file:./signed-session-test.db";
process.env.DATABASE_URL = dbUrl;
process.env.SESSION_SECRET = "unit-test-session-secret";

describe("signed browser sessions (Vercel multi-instance)", () => {
  const prisma = new PrismaClient();

  before(() => {
    execSync("npx prisma db push --skip-generate --force-reset", {
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: "pipe",
    });
  });

  after(async () => {
    await prisma.$disconnect();
  });

  it("issues zs1 tokens that resolve without a Session row", async () => {
    const auth = await import("../src/lib/auth");

    const uid = `user_signed_${Date.now()}`;
    await prisma.user.create({
      data: {
        id: uid,
        phone: `199${String(Date.now()).slice(-8)}`,
        nickname: "signed",
        orgName: "",
        passwordHash: "x",
      },
    });

    const token = await auth.createUserSession(uid);
    assert.match(token, /^zs1\./);

    // Drop the Session row to simulate another Vercel isolate's empty /tmp DB.
    await prisma.session.deleteMany({ where: { userId: uid } });

    const resolved = await auth.resolveUserId(
      new Request("http://localhost/api/chat", {
        headers: { "x-auth-token": token, "x-user-id": uid },
      }),
    );
    assert.equal(resolved, uid);

    const mismatch = await auth.resolveUserId(
      new Request("http://localhost/api/chat", {
        headers: { "x-auth-token": token, "x-user-id": "someone-else" },
      }),
    );
    assert.equal(mismatch, null);
  });
});
