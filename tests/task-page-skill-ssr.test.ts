/**
 * 任务页顶栏技能标签的「服务端首帧」契约。
 *
 * 缺陷：真实会话的顶栏技能标签只由两部分供给 —— 捕获回放夹具（只对存档会话
 * 存在）和 URL 的 `?skill=`（刷新后消失）。真实会话两者都没有，标签完全依赖
 * 客户端 `loadMessages()` 拿到的 `conversation.skill`，也就是要等一次 `/api/chat`
 * 往返，于是服务端首帧的 HTML 里没有标签、刷新时先空一下再出现。
 *
 * 修法：任务页在 RSC 里按当前用户查一次 `Conversation.skill`（只 select 这一列），
 * 把结果并进 `topbarSkill`，仍然让捕获夹具优先。
 *
 * 这个文件断言的每一条都是**能真的失败**的回退点：
 *   1. 页面确实查了会话 skill，而且只 select skill（不是 loadConversationView，
 *      也不是 include 消息）；
 *   2. `topbarSkill` 的兜底顺序：捕获夹具在前、持久值在后；
 *   3. `auth.ts` 新增了「按 token 值解析 userId」的 helper，且会话查询只有一份
 *      实现（`resolveUserId` 复用它，不许出现第二份 Session 查询）；
 *   4. 未登录 / 查不到 / 抛错时降级成 undefined，绝不 500；
 *   5. 该路由从静态预渲染变成动态渲染（每用户不同），且没有 force-static。
 *
 * 注意：第 1~5 条是静态源码断言；最后一条用临时 SQLite 真跑 helper，
 * 起的是 mkdtemp 里的库，不碰 prisma/dev.db，也不跑 `prisma db push`。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const TASK_PAGE = "src/app/workbench/t/[id]/page.tsx";
const AUTH = "src/lib/auth.ts";

/** 折叠空白后再断言，避免为了让测试过而写死缩进。 */
function source(path: string): string {
  return readFileSync(path, "utf8").replace(/\s+/g, " ");
}

test("the task page reads the persisted skill server-side with a skill-only select", () => {
  const page = source(TASK_PAGE);
  // 一条查询、两个条件：会话 id + 当前用户（别人的会话读不出来）。
  assert.match(page, /prisma\.conversation\.findFirst\(\{/);
  assert.match(page, /where: \{ id: conversationId, userId \}/);
  assert.match(page, /select: \{ skill: true \}/);
  // 首帧只要一列：消息读模型（全量消息）不能被搬进来。
  // 只匹配 import/调用，不匹配注释里的文字。
  assert.doesNotMatch(page, /loadConversationView\(/, "the first frame must not load the full message view");
  assert.doesNotMatch(page, /import[^;]*loadConversationView/, "the message read model must stay out of this page");
  assert.doesNotMatch(page, /include: \{/, "the skill probe must not include relations or messages");
  // 身份来自 next/headers 的 cookie，按值解析，不拼回请求头。
  assert.match(page, /import \{ cookies \} from "next\/headers"/);
  assert.match(page, /await cookies\(\)/);
  assert.match(page, /resolveUserIdFromToken\(/);
  assert.match(page, /\bSESSION_COOKIE\b/);
  assert.doesNotMatch(page, /headers\.set\(\s*"cookie"/i, "never re-attach a decoded cookie to a header (ByteString TypeError)");
});

test("topbarSkill prefers the captured fixture, then the URL, then the persisted skill", () => {
  const page = source(TASK_PAGE);
  const line = /topbarSkill=\{([^}]*)\}/.exec(page)?.[1];
  assert.ok(line, "the page must pass topbarSkill");
  assert.match(line, /capturedSession\?\.skill \?\? skill \?\? persistedSkill \?\? undefined/);
  // 顺序本身也要断言：捕获夹具是回放的权威，持久值只能垫底。
  const captured = line.indexOf("capturedSession?.skill");
  const persisted = line.indexOf("persistedSkill");
  assert.ok(captured >= 0, "capturedSession?.skill must stay in the chain");
  assert.ok(persisted > captured, "the persisted skill must come after the captured fixture");
});

test("auth exposes a token-value resolver and keeps a single session lookup", () => {
  const auth = source(AUTH);
  assert.match(
    auth,
    /export async function resolveUserIdFromToken\(token: string \| null \| undefined\): Promise<string \| null>/,
  );
  // 空 token 永远不是身份（也不是 demo 兜底）。
  assert.match(auth, /const value = \(token \|\| ""\)\.trim\(\); if \(!value\) return null;/);
  // 只有一份 Session 查询实现：两套逻辑漂移过一次（签名态 token 的行缺失曾经
  // 会走到 demo 兜底），所以这里数出现次数。
  const sessionQueries = auth.match(/prisma\.session\.findUnique\(/g) ?? [];
  assert.equal(sessionQueries.length, 1, "the Session row lookup must live in exactly one place");
  // resolveUserId 复用它，而不是再写一份。
  assert.match(auth, /const lookup = await lookupUserSession\(token\);/);
  assert.match(auth, /return "userId" in lookup \? lookup\.userId : null;/);
  // 查库失败必须是 null，不能抛（RSC 里抛出就是 500）。
  assert.match(auth, /catch \{ return \{ reason: "error", signed: isSigned \}; \}/);
});

test("no identity, a missing row or a query failure degrades to undefined instead of 500", () => {
  const page = source(TASK_PAGE);
  assert.match(page, /if \(!userId\) return undefined;/, "an anonymous request must not even query");
  assert.match(page, /catch \{ return undefined; \}/, "a failing query must degrade, not throw");
  assert.match(page, /return row\?\.skill \?\? undefined;/, "a NULL skill must stay undefined (never a fake default)");
  // 别忘了这一页现在必须动态渲染，而且不能被钉成静态。
  assert.doesNotMatch(page, /export const dynamic = "force-static"/);
  assert.match(page, /export const dynamic = "force-dynamic"/);
});

test("resolveUserIdFromToken maps a live session to its user and stays null otherwise", async () => {
  const directory = mkdtempSync(join(tmpdir(), "biomni-task-page-skill-"));
  const dbFile = join(directory, "skill-ssr.db");
  const dbUrl = "file:" + dbFile.replaceAll("\\", "/");
  const previousUrl = process.env.DATABASE_URL;
  try {
    // 完整 schema 的 DDL：离线 diff，不写任何既有库。
    const ddl = execFileSync(
      process.execPath,
      [
        resolve("node_modules/prisma/build/index.js"),
        "migrate",
        "diff",
        "--from-empty",
        "--to-schema-datamodel",
        "prisma/schema.prisma",
        "--script",
      ],
      { encoding: "utf8" },
    );
    const { DatabaseSync } = await import("node:sqlite");
    const raw = new DatabaseSync(dbFile);
    try {
      raw.exec(ddl);
    } finally {
      raw.close();
    }

    // 导入 @prisma/client 会把仓库 .env 重新灌进 process.env（DATABASE_URL
    // 指向 prisma/dev.db），所以这里在它之后再覆盖一次，确保下面 import 的
    // `src/lib/db` 拿到的就是临时库。
    await import("@prisma/client");
    process.env.DATABASE_URL = dbUrl;

    const OWNER = "u-task-page-skill";
    const { PrismaClient } = await import("@prisma/client");
    const seed = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    let token = "";
    try {
      await seed.user.create({
        data: { id: OWNER, nickname: OWNER, orgName: "skill", phone: "13900009601" },
      });
      await seed.conversation.create({
        data: { id: "conv-with-skill", userId: OWNER, title: "PCR", skill: "pcr-primer-design" },
      });
      await seed.conversation.create({ data: { id: "conv-no-skill", userId: OWNER, title: "空白" } });
    } finally {
      await seed.$disconnect().catch(() => undefined);
    }

    const auth = await import("../src/lib/auth");
    token = await auth.createUserSession(OWNER);
    assert.ok(token.length > 0, "a session token must be issued");

    // 正常路径：与 resolveUserId 同一份实现，结果必须一致。
    assert.equal(await auth.resolveUserIdFromToken(token), OWNER);
    const request = new Request("http://localhost/api/chat", { headers: { authorization: `Bearer ${token}` } });
    assert.equal(await auth.resolveUserId(request), OWNER);

    // 空 token / 垃圾 token / 被吊销 → null，且不抛。
    assert.equal(await auth.resolveUserIdFromToken(""), null);
    assert.equal(await auth.resolveUserIdFromToken(null), null);
    assert.equal(await auth.resolveUserIdFromToken(undefined), null);
    assert.equal(await auth.resolveUserIdFromToken("not-a-session-token"), null);
    await auth.revokeUserSessionToken(token);
    assert.equal(await auth.resolveUserIdFromToken(token), null);

    // 页面真正要读的那一列：有技能的会话读得出来，没技能的是 NULL。
    const { prisma } = await import("../src/lib/db");
    const withSkill = await prisma.conversation.findFirst({
      where: { id: "conv-with-skill", userId: OWNER },
      select: { skill: true },
    });
    assert.equal(withSkill?.skill, "pcr-primer-design");
    const stranger = await prisma.conversation.findFirst({
      where: { id: "conv-with-skill", userId: "somebody-else" },
      select: { skill: true },
    });
    assert.equal(stranger, null, "another user's conversation must not leak its skill");
    await prisma.$disconnect().catch(() => undefined);
  } finally {
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
    try {
      rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* 临时目录交给系统回收 */
    }
  }
});
