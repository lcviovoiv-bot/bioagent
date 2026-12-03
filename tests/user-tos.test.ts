/**
 * 服务条款接受记录（对齐上游 `GET/POST /v2/users/me/tos`）。
 *
 * 术语页只是一段静态正文，回答不了「这个用户同意的是哪一版、什么时候同意的」。
 * 这个文件钉住四件事：
 *   1. 端点语义：新用户 needsAcceptance=true、POST 后落版本与时间、缺省版本、
 *      版本不匹配 400、未登录 401、非对象 body 400；
 *   2. 幂等：重复 POST 不产生第二行、不改首次 acceptedAt（合规问的是第一次）；
 *   3. 隔离：A 的接受不影响 B 的 needsAcceptance（没有 userId 入参）；
 *   4. 迁移：schema 形状与 create 文件一致，create 文件连跑两遍不报错，
 *      UNIQUE(userId, version) 与删用户级联真的生效。
 */
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PrismaClient } from "@prisma/client";

process.env.DATABASE_URL = ownedDbUrl;

const SESSION_TTL_MS = 3_600_000;
const CREATE_FILE = "prisma/sql/20261125_user_tos_create.sql";

type Json = Record<string, unknown>;

const USERS = {
  fresh: "u-tos-fresh",
  idem: "u-tos-idem",
  mismatch: "u-tos-mismatch",
  a: "u-tos-a",
  b: "u-tos-b",
  empty: "u-tos-empty",
} as const;

let client: PrismaClient;
const sessions: Record<string, string> = {};

function call(
  handler: (req: Request) => Promise<Response>,
  method: string,
  init: { body?: unknown; rawBody?: string; userId?: string; session?: string; authenticated?: boolean } = {},
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (init.authenticated !== false) {
    headers["x-user-id"] = init.userId ?? USERS.fresh;
    headers["x-auth-token"] = init.session ?? sessions[USERS.fresh];
  }
  return handler(
    new Request("http://localhost/api/users/me/tos", {
      method,
      headers,
      ...(init.rawBody !== undefined
        ? { body: init.rawBody }
        : init.body !== undefined
          ? { body: JSON.stringify(init.body) }
          : {}),
    }),
  );
}

async function getTos(userId: string = USERS.fresh, session: string = sessions[USERS.fresh]) {
  const { GET } = await import("../src/app/api/users/me/tos/route");
  return call(GET, "GET", { userId, session });
}

async function postTos(
  body?: unknown,
  userId: string = USERS.fresh,
  session: string = sessions[USERS.fresh],
) {
  const { POST } = await import("../src/app/api/users/me/tos/route");
  return call(POST, "POST", { body, userId, session });
}

async function countRows(userId: string): Promise<number> {
  const rows = await client.$queryRawUnsafe<Array<{ n: bigint | number }>>(
    'SELECT COUNT(*) AS n FROM "UserTosAcceptance" WHERE "userId" = ?',
    userId,
  );
  return Number(rows[0]?.n ?? 0);
}

before(async () => {
  execFileSync(
    process.execPath,
    [join(process.cwd(), "node_modules", "prisma", "build", "index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: process.env, stdio: "pipe" },
  );

  const { PrismaClient } = await import("@prisma/client");
  client = new PrismaClient();
  const { hashSessionToken } = await import("../src/lib/auth");

  let phone = 13900000750;
  for (const userId of Object.values(USERS)) {
    await client.user.create({
      data: {
        id: userId,
        nickname: userId,
        orgName: "lab",
        phone: String(phone++),
        wallet: { create: { availableFen: 0, frozenFen: 0 } },
      },
    });
    const token = `w13-tos-session-${userId}`;
    sessions[userId] = token;
    await client.session.create({
      data: { userId, tokenHash: hashSessionToken(token), expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
    });
  }
});

after(async () => {
  if (client) await client.$disconnect();
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect().catch(() => undefined);
  rmSync(ownedDbDir, { recursive: true, force: true });
});

describe("GET/POST /api/users/me/tos", () => {
  it("a fresh user needs acceptance and has no accepted version or time", async () => {
    const { CURRENT_TERMS_VERSION } = await import("../src/lib/legal/terms");
    const res = await getTos();
    assert.equal(res.status, 200);
    const body = (await res.json()) as Json;
    assert.equal(body.currentVersion, CURRENT_TERMS_VERSION);
    assert.equal(body.acceptedVersion, null);
    assert.equal(body.acceptedAt, null);
    assert.equal(body.needsAcceptance, true);
  });

  it("POST records the current version and GET agrees", async () => {
    const { CURRENT_TERMS_VERSION } = await import("../src/lib/legal/terms");
    const res = await postTos({ version: CURRENT_TERMS_VERSION });
    assert.equal(res.status, 200);
    const body = (await res.json()) as Json;
    assert.equal(body.acceptedVersion, CURRENT_TERMS_VERSION);
    assert.equal(body.needsAcceptance, false);
    assert.equal(typeof body.acceptedAt, "string");
    assert.ok(!Number.isNaN(Date.parse(String(body.acceptedAt))), "acceptedAt is an ISO timestamp");

    const read = (await (await getTos()).json()) as Json;
    assert.equal(read.acceptedVersion, CURRENT_TERMS_VERSION);
    assert.equal(read.acceptedAt, body.acceptedAt, "GET returns the same instant POST recorded");
    assert.equal(read.needsAcceptance, false);
  });

  it("POST without a version accepts the current one", async () => {
    const { CURRENT_TERMS_VERSION } = await import("../src/lib/legal/terms");
    const res = await postTos({}, USERS.empty, sessions[USERS.empty]);
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as Json).acceptedVersion, CURRENT_TERMS_VERSION);
  });

  it("repeating POST is idempotent: one row, first acceptedAt kept", async () => {
    const userId = USERS.idem;
    const session = sessions[userId];
    const first = (await (await postTos(undefined, userId, session)).json()) as Json;
    assert.equal(await countRows(userId), 1);

    // 跨过一个毫秒再点第二次，确保「时间没变」不是因为两次落在同一毫秒。
    await new Promise((resolve) => setTimeout(resolve, 15));
    const second = (await (await postTos(undefined, userId, session)).json()) as Json;

    assert.equal(await countRows(userId), 1, "a second acceptance must not add a row");
    assert.equal(second.acceptedAt, first.acceptedAt, "first acceptedAt is the fact, not the last click");
    assert.equal(second.acceptedVersion, first.acceptedVersion);
  });

  it("rejects a version that is not current with 400 terms_version_mismatch", async () => {
    const userId = USERS.mismatch;
    const session = sessions[userId];
    const res = await postTos({ version: "2020-01-01" }, userId, session);
    assert.equal(res.status, 400);
    const body = (await res.json()) as Json;
    assert.equal(body.error, "terms_version_mismatch");
    assert.equal(typeof body.currentVersion, "string");
    assert.equal(await countRows(userId), 0, "a rejected acceptance must not persist");

    const state = (await (await getTos(userId, session)).json()) as Json;
    assert.equal(state.needsAcceptance, true);
  });

  it("rejects a non-string version and a non-object body with 400", async () => {
    const userId = USERS.mismatch;
    const session = sessions[userId];
    const wrongType = await postTos({ version: 20261030 }, userId, session);
    assert.equal(wrongType.status, 400);
    assert.equal(((await wrongType.json()) as Json).error, "terms_version_invalid");

    const { POST } = await import("../src/app/api/users/me/tos/route");
    const arrayBody = await call(POST, "POST", { body: ["x"], userId, session });
    assert.equal(arrayBody.status, 400);
    assert.equal(((await arrayBody.json()) as Json).error, "invalid_body");
    assert.equal(await countRows(userId), 0);
  });

  it("keeps one user's acceptance invisible to another user", async () => {
    const { CURRENT_TERMS_VERSION } = await import("../src/lib/legal/terms");
    const accepted = await postTos(undefined, USERS.a, sessions[USERS.a]);
    assert.equal(accepted.status, 200);

    const other = (await (await getTos(USERS.b, sessions[USERS.b])).json()) as Json;
    assert.equal(other.acceptedVersion, null, "B must not inherit A's acceptance");
    assert.equal(other.needsAcceptance, true);

    const mine = (await (await getTos(USERS.a, sessions[USERS.a])).json()) as Json;
    assert.equal(mine.acceptedVersion, CURRENT_TERMS_VERSION);
    assert.equal(mine.needsAcceptance, false);
  });

  it("refuses an unauthenticated read and write", async () => {
    const { GET, POST } = await import("../src/app/api/users/me/tos/route");
    const get = await call(GET, "GET", { authenticated: false });
    assert.equal(get.status, 401);
    assert.equal(((await get.json()) as Json).error, "unauthenticated");
    const post = await call(POST, "POST", { authenticated: false, body: {} });
    assert.equal(post.status, 401);
  });
});

describe("terms constants", () => {
  it("keeps the current version inside the history and the history sorted", async () => {
    const { CURRENT_TERMS_VERSION, TERMS_HISTORY, findTermsVersion, isCurrentTermsVersion } = await import(
      "../src/lib/legal/terms"
    );
    assert.match(CURRENT_TERMS_VERSION, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(TERMS_HISTORY.length >= 1);
    assert.equal(TERMS_HISTORY[0].version, CURRENT_TERMS_VERSION, "history[0] is the current version");
    assert.equal(findTermsVersion(CURRENT_TERMS_VERSION)?.effectiveDate, CURRENT_TERMS_VERSION);
    assert.equal(isCurrentTermsVersion(CURRENT_TERMS_VERSION), true);
    assert.equal(isCurrentTermsVersion("2020-01-01"), false);
  });
});

describe("the create migration is idempotent and enforces the contract", () => {
  /** 与 shell 的 `apply_create_sql` 同法切句：逐行累加，遇到以 `;` 结尾的行才成句。 */
  function ddlStatements(sql: string): string[] {
    const out: string[] = [];
    let pending = "";
    for (const raw of sql.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("--")) continue;
      pending = pending ? `${pending} ${line}` : line;
      if (pending.endsWith(";")) {
        out.push(pending);
        pending = "";
      }
    }
    assert.equal(pending, "", "unterminated DDL statement");
    return out;
  }

  it("declares the model shape the migration must match", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const start = schema.indexOf("model UserTosAcceptance {");
    assert.ok(start >= 0, "schema.prisma is missing model UserTosAcceptance");
    const block = schema.slice(start, schema.indexOf("\n}", start));
    assert.match(block, /\bid\s+String\s+@id/);
    assert.match(block, /\buserId\s+String/);
    assert.match(block, /\bversion\s+String/);
    assert.match(block, /\bacceptedAt\s+DateTime/);
    assert.match(block, /@@unique\(\[userId, version\]\)/, "one row per (user, version)");
    assert.match(schema, /\btosAcceptances\s+UserTosAcceptance\[\]/, "User must expose its acceptance rows");

    const sql = readFileSync(CREATE_FILE, "utf8");
    assert.match(CREATE_FILE, /_create\.sql$/, "the shell runner only discovers *_create.sql for DDL");
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS "UserTosAcceptance_userId_version_key"/);
    assert.match(sql, /ON DELETE CASCADE/);
    assert.equal(readFileSync(CREATE_FILE.replace(/\.sql$/, ".md"), "utf8").length > 0, true);
    const statements = ddlStatements(sql);
    for (const statement of statements) {
      assert.match(statement, /^CREATE (TABLE|UNIQUE INDEX) IF NOT EXISTS /);
      assert.doesNotMatch(statement, /\bDROP\b/i);
    }
  });

  it("runs the create file twice without error and enforces unique + cascade", () => {
    const sql = readFileSync(join(process.cwd(), CREATE_FILE), "utf8");
    const db = new DatabaseSync(":memory:");
    try {
      db.exec("PRAGMA foreign_keys = ON");
      db.exec('CREATE TABLE "User" ("id" TEXT PRIMARY KEY)');
      db.prepare('INSERT INTO "User" ("id") VALUES (?)').run(USERS.a);

      for (let run = 0; run < 2; run += 1) {
        for (const statement of ddlStatements(sql)) db.exec(statement);
      }

      db.prepare(
        'INSERT INTO "UserTosAcceptance" ("id", "userId", "version", "acceptedAt") VALUES (?, ?, ?, ?)',
      ).run("tos1", USERS.a, "2026-10-30", Date.now());
      assert.throws(
        () =>
          db
            .prepare(
              'INSERT INTO "UserTosAcceptance" ("id", "userId", "version", "acceptedAt") VALUES (?, ?, ?, ?)',
            )
            .run("tos2", USERS.a, "2026-10-30", Date.now()),
        /UNIQUE/,
        "(user, version) must be unique",
      );
      // 同一用户的不同版本是允许的：版本升级会留下历史行。
      db.prepare(
        'INSERT INTO "UserTosAcceptance" ("id", "userId", "version", "acceptedAt") VALUES (?, ?, ?, ?)',
      ).run("tos3", USERS.a, "2026-12-01", Date.now());

      db.prepare('DELETE FROM "User" WHERE "id" = ?').run(USERS.a);
      assert.equal(
        (db.prepare('SELECT COUNT(*) AS n FROM "UserTosAcceptance"').get() as { n: number }).n,
        0,
        "deleting the user must take acceptance rows with it",
      );
    } finally {
      db.close();
    }
  });
});
