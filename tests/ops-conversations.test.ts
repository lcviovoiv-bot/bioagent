import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createAdminSession,
  createUserSession,
  hashPassword,
  OPS_COOKIE,
  SESSION_COOKIE,
} from "../src/lib/auth";
import { GET as listConversations } from "../src/app/api/ops/conversations/route";
import { GET as getConversationDetail } from "../src/app/api/ops/conversations/[id]/route";

// Absolute, not `file:./…` (a relative SQLite URL resolves against the directory
// of the schema the client was generated from, not this checkout), and a fresh
// path per process: a leftover file from an earlier run silently doubles the
// seeded rows, because deleting a still-open SQLite file on Windows fails.
const dbPath = join(mkdtempSync(join(tmpdir(), "biomni-ops-conversations-")), "ops.db").replace(/\\/g, "/");
const dbUrl = `file:${dbPath}`;
process.env.DATABASE_URL = dbUrl;

type Seed = {
  prisma: PrismaClient;
  adminToken: string;
  userToken: string;
  conversationId: string;
  otherConversationId: string;
};

async function seed(): Promise<Seed> {
  const prisma = new PrismaClient();
  const stamp = Date.now();

  const admin = await prisma.adminUser.create({
    data: {
      username: `ops-conv-${stamp}`,
      passwordHash: hashPassword("admin123"),
      role: "super",
    },
  });

  const uid = `conv-user-${stamp}`;
  await prisma.user.create({
    data: {
      id: uid,
      nickname: "王研究员",
      orgName: "中南大学湘雅医院",
      phone: "13900007701",
      wallet: { create: { availableFen: 0, frozenFen: 0 } },
    },
  });

  const conversationId = `conv-${stamp}`;
  await prisma.conversation.create({
    data: {
      id: conversationId,
      userId: uid,
      context: JSON.stringify({ mode: "analysis" }),
      messages: {
        create: [
          { role: "user", content: "我有 6 个小鼠样本想做差异表达分析", payload: "{}" },
          {
            role: "assistant",
            content: "建议走 bulk-rnaseq 流程，先做 QC 再比对。",
            payload: JSON.stringify({ cards: [{ type: "pipeline", id: "bulk-rnaseq-v1" }] }),
          },
          { role: "user", content: "预算大概多少？", payload: "{}" },
        ],
      },
    },
  });

  const otherId = `conv-other-${stamp}`;
  await prisma.conversation.create({
    data: {
      id: otherId,
      userId: uid,
      messages: {
        create: [{ role: "user", content: "空间转录组 visium 怎么做", payload: "{}" }],
      },
    },
  });

  const adminToken = await createAdminSession(admin.id);
  const userToken = await createUserSession(uid);
  return { prisma, adminToken, userToken, conversationId, otherConversationId: otherId };
}

/**
 * One shared seed. Re-seeding per test stacks rows in the same SQLite file (the
 * schema is only pushed once), so totals grow 2 → 4 → 6 and search assertions
 * count every earlier seed's matches too.
 */
let S: Seed;

before(async () => {
  const { rm } = await import("fs/promises");
  await rm(dbPath, { force: true }).catch(() => undefined);
  await rm(`${dbPath}-journal`, { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  S = await seed();
});

after(async () => {
  // `before` may have thrown before the seed landed; a blind dereference here
  // replaces the real setup error with "cannot read properties of undefined".
  await S?.prisma?.$disconnect();
  const { unlink } = await import("fs/promises");
  await unlink(dbPath).catch(() => undefined);
});

function reqAsAdmin(token: string, url: string) {
  return new Request(url, { headers: { cookie: `${OPS_COOKIE}=${token}` } });
}

function reqAsUser(token: string, url: string) {
  return new Request(url, { headers: { cookie: `${SESSION_COOKIE}=${token}` } });
}

type ListBody = {
  total: number;
  conversations: {
    id: string;
    user: { nickname: string; orgName: string };
    messageCount: number;
    lastPreview: string;
    lastRole: string | null;
  }[];
};

describe("ops conversation visibility", () => {
  it("rejects anonymous callers with 401", async () => {
    const res = await listConversations(new Request("http://localhost/api/ops/conversations"));
    assert.equal(res.status, 401);
  });

  it("rejects an ordinary user session with 403", async () => {
    const res = await listConversations(
      reqAsUser(S.userToken, "http://localhost/api/ops/conversations"),
    );
    assert.equal(res.status, 403);
  });

  it("lists threads with user identity, message count and last-turn preview", async () => {
    const res = await listConversations(
      reqAsAdmin(S.adminToken, "http://localhost/api/ops/conversations"),
    );
    assert.equal(res.status, 200);
    const json = (await res.json()) as ListBody;
    assert.equal(json.total, 2);
    const row = json.conversations.find((c) => c.id === S.conversationId);
    assert.ok(row, "seeded conversation should be listed");
    assert.equal(row.messageCount, 3);
    assert.equal(row.user.nickname, "王研究员");
    assert.equal(row.user.orgName, "中南大学湘雅医院");
    // Preview comes from the newest turn, not the oldest.
    assert.equal(row.lastRole, "user");
    assert.equal(row.lastPreview, "预算大概多少？");
  });

  it("finds a thread by what was said, not just by who said it", async () => {
    const res = await listConversations(
      reqAsAdmin(S.adminToken, "http://localhost/api/ops/conversations?q=差异表达"),
    );
    const json = (await res.json()) as ListBody;
    assert.equal(json.total, 1);
    assert.equal(json.conversations[0].id, S.conversationId);
  });

  it("finds every thread of a user by nickname and by org name", async () => {
    const byNick = (await (
      await listConversations(
        reqAsAdmin(S.adminToken, "http://localhost/api/ops/conversations?q=王研究员"),
      )
    ).json()) as ListBody;
    assert.equal(byNick.total, 2);

    const byOrg = (await (
      await listConversations(
        reqAsAdmin(S.adminToken, "http://localhost/api/ops/conversations?q=湘雅"),
      )
    ).json()) as ListBody;
    assert.equal(byOrg.total, 2);
  });

  it("returns the full transcript oldest-first with payload parsed", async () => {
    const res = await getConversationDetail(
      reqAsAdmin(S.adminToken, `http://localhost/api/ops/conversations/${S.conversationId}`),
      { params: Promise.resolve({ id: S.conversationId }) },
    );
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      conversation: {
        messages: { role: string; content: string; payload: unknown }[];
        context: { mode: string } | null;
      };
    };
    assert.equal(json.conversation.messages.length, 3);
    assert.deepEqual(
      json.conversation.messages.map((m) => m.role),
      ["user", "assistant", "user"],
    );
    assert.equal(json.conversation.messages[0].content, "我有 6 个小鼠样本想做差异表达分析");
    // Cards live in the payload JSON; ops needs them parsed, not as a string.
    const cards = json.conversation.messages[1].payload as { cards?: { id: string }[] };
    assert.equal(cards?.cards?.[0]?.id, "bulk-rnaseq-v1");
    assert.deepEqual(json.conversation.context, { mode: "analysis" });
  });

  it("404s an unknown conversation instead of throwing", async () => {
    const res = await getConversationDetail(
      reqAsAdmin(S.adminToken, "http://localhost/api/ops/conversations/does-not-exist"),
      { params: Promise.resolve({ id: "does-not-exist" }) },
    );
    assert.equal(res.status, 404);
  });
});
