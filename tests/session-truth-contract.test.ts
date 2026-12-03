/**
 * 会话真值契约：模型身份 + cancel 判据。
 *
 * 这一组测试钉的是「库里可查询的事实」，不是 JSON 透传：
 *  * `sessions/create` 的 `llm`（tier 或 model id）/ `model_profile` / `auto_mode`
 *    落成 `Conversation` 的列，读投影给出 `model_identity`；
 *  * cancel 的 `heartbeat_alive` / `queued_run_cancelled` / `cancel_cutoff_at`
 *    按 REA-2 的口径（心跳存亡，不是 `force`）产出；
 *  * additive 迁移可重放：缺列的旧库跑两遍 `ensure-sqlite-additive.sh`，第一遍
 *    补列、第二遍全 ok，行数不变。
 *
 * 证据：REA-3 `Q3-AUTO-MODEL-20261202.md`、REA-2 `Q2-CANCEL-20261202.md`、
 * REA-Q2B `Q2B-QUEUED-20261202.md`。
 *
 * 需要真库：临时目录 + `prisma db push --skip-generate`，全程不碰产线、不联网。
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const root = mkdtempSync(join(tmpdir(), "session-truth-"));
const dbFile = join(root, "contract.sqlite");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
// 档位 → 模型由部署期 env 决定；测试把它钉成明确的 fixture，避免跟着
// config/biomni-llm-profile.json 的默认模型漂移。
process.env.BIOAGENT_MODEL_STANDARD = "fixture-vendor/standard-fixture";
process.env.BIOAGENT_MODEL_MAX = "fixture-vendor/max-fixture";

let prisma: typeof import("../src/lib/db").prisma;
let createEmptySession: typeof import("../src/app/api/agent/sessions/_lib/session-store").createEmptySession;
let loadConversationView: typeof import("../src/lib/agent/chat-message-view").loadConversationView;
let cancelConversationRuns: typeof import("../src/app/api/agent/sessions/_lib/cancel").cancelConversationRuns;
let prismaSessionStateStore: typeof import("../src/app/api/agent/sessions/_lib/session-state").prismaSessionStateStore;
let modelIdentity: typeof import("../src/lib/agent/model-identity");

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ createEmptySession } = await import("../src/app/api/agent/sessions/_lib/session-store"));
  ({ loadConversationView } = await import("../src/lib/agent/chat-message-view"));
  ({ cancelConversationRuns } = await import("../src/app/api/agent/sessions/_lib/cancel"));
  ({ prismaSessionStateStore } = await import("../src/app/api/agent/sessions/_lib/session-state"));
  modelIdentity = await import("../src/lib/agent/model-identity");
});

after(async () => {
  if (prisma) await prisma.$disconnect();
  rmSync(root, { recursive: true, force: true });
  delete process.env.BIOAGENT_MODEL_STANDARD;
  delete process.env.BIOAGENT_MODEL_MAX;
});

let seq = 0;
async function seedUser(): Promise<string> {
  const n = ++seq;
  const userId = `session-truth-user-${n}`;
  await prisma.user.create({
    data: { id: userId, nickname: userId, orgName: "test", phone: `135${String(n).padStart(8, "0")}` },
  });
  return userId;
}

type IdentityColumns = {
  autoMode: boolean;
  requestedLlm: string;
  requestedLlmIsTier: boolean;
  modelProfile: string;
  registryModelId: string;
  modelFamily: string;
  standardProfileModelId: string;
  maxProfileModelId: string;
};

async function identityRow(conversationId: string): Promise<IdentityColumns> {
  const rows = await prisma.$queryRawUnsafe<IdentityColumns[]>(
    `SELECT "autoMode", "requestedLlm", "requestedLlmIsTier", "modelProfile", "registryModelId", ` +
      `"modelFamily", "standardProfileModelId", "maxProfileModelId" FROM "Conversation" WHERE "id" = ?`,
    conversationId,
  );
  assert.equal(rows.length, 1);
  return rows[0];
}

async function cutoffRow(conversationId: string): Promise<Date | null> {
  const rows = await prisma.$queryRawUnsafe<Array<{ v: Date | null }>>(
    `SELECT "cancelCutoffAt" AS v FROM "AgentSessionState" WHERE "conversationId" = ?`,
    conversationId,
  );
  return rows[0]?.v ?? null;
}

test("llm 是档位时落 tier 标记，家族由解析结果推出", async () => {
  const userId = await seedUser();
  const session = await createEmptySession({
    userId,
    projectId: null,
    title: "tier",
    options: { llm: "max", auto_mode: true, agent_runtime: "a1" },
  });

  const row = await identityRow(session.id);
  assert.equal(row.requestedLlm, "max");
  assert.equal(row.requestedLlmIsTier, true, "max 是档位，不是 model id");
  assert.equal(row.registryModelId, "fixture-vendor/max-fixture");
  assert.equal(row.modelFamily, "fixture-vendor");
  assert.equal(row.autoMode, true);
  // 请求没带 model_profile 时列里就是空串：不把 tier 回填成 profile。
  assert.equal(row.modelProfile, "");

  const view = await loadConversationView({ conversationId: session.id, userId });
  assert.ok(view);
  assert.deepEqual(view.model_identity.request, { llm: "max", llm_kind: "tier", model_profile: "" });
  assert.equal(view.model_identity.resolved.registry_model_id, "fixture-vendor/max-fixture");
  assert.equal(view.model_identity.resolved.model_family, "fixture-vendor");
  assert.equal(view.model_identity.auto_mode, true);
  assert.equal(view.model_identity.agent_runtime, "a1");
});

test("llm 是完整 model id 时原样保留，不当档位", async () => {
  const userId = await seedUser();
  const session = await createEmptySession({
    userId,
    projectId: null,
    title: "model-id",
    options: { llm: "fireworks/glm-5p3-flash-high" },
  });

  const row = await identityRow(session.id);
  assert.equal(row.requestedLlmIsTier, false);
  assert.equal(row.registryModelId, "fireworks/glm-5p3-flash-high");
  assert.equal(row.modelFamily, "fireworks");

  const view = await loadConversationView({ conversationId: session.id, userId });
  assert.equal(view?.model_identity.request.llm_kind, "model");
  assert.equal(view?.model_identity.resolved.registry_model_id, "fireworks/glm-5p3-flash-high");
});

test("两个模型键都没带：profile 列留空，但 standard 快照按缺省解析", async () => {
  const userId = await seedUser();
  const session = await createEmptySession({ userId, projectId: null, title: "default-profile", options: {} });

  const row = await identityRow(session.id);
  assert.equal(row.requestedLlm, "");
  assert.equal(row.requestedLlmIsTier, false);
  assert.equal(row.modelProfile, "", "缺省 standard 不能改写成请求原值");
  assert.equal(row.registryModelId, "fixture-vendor/standard-fixture");
  assert.equal(row.standardProfileModelId, "fixture-vendor/standard-fixture");
  assert.equal(row.maxProfileModelId, "fixture-vendor/max-fixture");
});

test("auto_mode 缺席读回 false（不是 undefined）", async () => {
  const userId = await seedUser();
  const session = await createEmptySession({
    userId,
    projectId: null,
    title: "auto-absent",
    options: { llm: "standard" },
  });

  assert.equal((await identityRow(session.id)).autoMode, false);
  const view = await loadConversationView({ conversationId: session.id, userId });
  assert.equal(view?.model_identity.auto_mode, false);
  assert.equal(typeof view?.model_identity.auto_mode, "boolean");
});

test("迁移前的旧行回退到 optionsJson：请求键还原，解析结果不编造", async () => {
  const userId = await seedUser();
  const session = await createEmptySession({
    userId,
    projectId: null,
    title: "legacy",
    options: { model_profile: "premium", auto_mode: true, agent_runtime: "legacy-runtime" },
  });
  // 模拟迁移前的行：身份列全空（旧版本根本没写过这些列）。
  await prisma.$executeRawUnsafe(
    `UPDATE "Conversation" SET "autoMode" = 0, "agentRuntime" = '', "requestedLlm" = '', "requestedLlmIsTier" = 0, ` +
      `"modelProfile" = '', "registryModelId" = '', "modelFamily" = '', "standardProfileModelId" = '', ` +
      `"maxProfileModelId" = '' WHERE "id" = ?`,
    session.id,
  );

  const view = await loadConversationView({ conversationId: session.id, userId });
  assert.ok(view);
  assert.deepEqual(view.model_identity.request, { llm: "", llm_kind: "", model_profile: "premium" });
  assert.equal(view.model_identity.auto_mode, true);
  assert.equal(view.model_identity.agent_runtime, "legacy-runtime");
  assert.equal(view.model_identity.resolved.registry_model_id, "", "当时没落库就不补");
  assert.equal(view.model_identity.resolved.model_family, "");
});

test("cancel 判据是心跳而不是 force：新鲜心跳不写 cutoff，陈旧心跳写", async () => {
  const userId = await seedUser();
  const store = prismaSessionStateStore();

  // 新鲜心跳：刚 ping 过 → 停在 checkpoint 分支。
  const live = await createEmptySession({ userId, projectId: null, title: "live", options: { llm: "max" } });
  await store.patch(live.id, { pinged: true }, new Date());
  const aliveOutcome = await cancelConversationRuns({ userId, conversationId: live.id, mode: "force" });
  assert.equal(aliveOutcome.heartbeat_alive, true);
  assert.equal(aliveOutcome.queued_run_cancelled, false);
  assert.equal(aliveOutcome.cancel_cutoff_at, null);
  assert.equal(await cutoffRow(live.id), null, "有心跳分支不写 cancel_cutoff_at");

  // 陈旧心跳：一小时前 ping 过（心跳阈值是秒级）→ 无心跳分支。
  const stale = await createEmptySession({ userId, projectId: null, title: "stale", options: { llm: "max" } });
  await store.patch(stale.id, { pinged: true }, new Date(Date.now() - 60 * 60 * 1000));
  const staleOutcome = await cancelConversationRuns({ userId, conversationId: stale.id, mode: "cooperative" });
  assert.equal(staleOutcome.heartbeat_alive, false);
  assert.equal(staleOutcome.queued_run_cancelled, true);
  assert.ok(staleOutcome.cancel_cutoff_at, "无心跳分支要回显 ISO 串");
  assert.ok(!Number.isNaN(Date.parse(staleOutcome.cancel_cutoff_at!)));
  assert.ok((await cutoffRow(stale.id)) !== null, "无心跳分支要落到会话级列");

  // 从来没 ping 过也是"没有心跳"，不能当成刚 ping 过。
  const never = await createEmptySession({ userId, projectId: null, title: "never", options: {} });
  const neverOutcome = await cancelConversationRuns({ userId, conversationId: never.id, mode: "cooperative" });
  assert.equal(neverOutcome.heartbeat_alive, false);
  assert.equal(neverOutcome.queued_run_cancelled, true);
});

test("cancel 的三种 mode 共用同一份 outcome 形状（含新字段）", async () => {
  const userId = await seedUser();
  const session = await createEmptySession({ userId, projectId: null, title: "shape", options: {} });
  const keys = (o: object) => Object.keys(o).sort();
  const cooperative = await cancelConversationRuns({ userId, conversationId: session.id, mode: "cooperative" });
  const forced = await cancelConversationRuns({ userId, conversationId: session.id, mode: "force" });
  assert.deepEqual(keys(forced), keys(cooperative));
  for (const key of ["heartbeat_alive", "queued_run_cancelled", "cancel_cutoff_at", "mode", "requested", "forced", "skipped"]) {
    assert.ok(key in cooperative, key);
  }
});

test("parseLlmRequest 与 modelFamilyOf 的判别（纯函数）", () => {
  assert.deepEqual(modelIdentity.parseLlmRequest("max"), { raw: "max", tier: "max", modelId: "" });
  assert.deepEqual(modelIdentity.parseLlmRequest("premium"), { raw: "premium", tier: "max", modelId: "" });
  assert.deepEqual(modelIdentity.parseLlmRequest("fireworks/glm-5p3-flash-high"), {
    raw: "fireworks/glm-5p3-flash-high",
    tier: null,
    modelId: "fireworks/glm-5p3-flash-high",
  });
  assert.deepEqual(modelIdentity.parseLlmRequest(undefined), { raw: "", tier: null, modelId: "" });
  assert.deepEqual(modelIdentity.parseLlmRequest("   "), { raw: "", tier: null, modelId: "" });
  assert.equal(modelIdentity.modelFamilyOf("fireworks/glm-5p3-flash-high"), "fireworks");
  assert.equal(modelIdentity.modelFamilyOf("gpt-6.1-sol-high"), "gpt");
  assert.equal(modelIdentity.modelFamilyOf("claude"), "claude");
  assert.equal(modelIdentity.modelFamilyOf(""), "");
});

test("additive 迁移可重放：旧库补列两次，第二次全 ok，行数不变", () => {
  const legacy = join(root, "legacy.sqlite");
  // 造"缺列旧库"：先按当前 schema 建库，再把本次新增的 10 列 DROP 掉。
  // 比手写最小 DDL 更接近真实历史库（其余表/索引都在）。
  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `file:${legacy.replaceAll("\\", "/")}`;
  try {
    new DatabaseSync(legacy).close();
    execFileSync(
      process.execPath,
      [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"],
      { env: process.env, stdio: "pipe" },
    );
  } finally {
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  }

  const added: Array<[string, string]> = [
    ["Conversation", "autoMode"],
    ["Conversation", "agentRuntime"],
    ["Conversation", "requestedLlm"],
    ["Conversation", "requestedLlmIsTier"],
    ["Conversation", "modelProfile"],
    ["Conversation", "registryModelId"],
    ["Conversation", "modelFamily"],
    ["Conversation", "standardProfileModelId"],
    ["Conversation", "maxProfileModelId"],
    ["AgentSessionState", "cancelCutoffAt"],
  ];

  const prep = new DatabaseSync(legacy);
  try {
    for (const [table, column] of added) prep.exec(`ALTER TABLE "${table}" DROP COLUMN "${column}"`);
    prep.exec(`
      INSERT INTO "User" ("id", "nickname", "orgName", "phone") VALUES ('legacy-user', 'legacy', 'test', '13500000000');
      INSERT INTO "Conversation" ("id", "userId", "title") VALUES
        ('legacy-1', 'legacy-user', 'legacy one'),
        ('legacy-2', 'legacy-user', 'legacy two');
    `);
  } finally {
    prep.close();
  }

  const script = resolve("deploy/tencent-cloud/ensure-sqlite-additive.sh");
  const run = () => execFileSync("bash", [script, legacy], { cwd: resolve("."), encoding: "utf8" });

  const first = run();
  assert.match(first, /added Conversation\.autoMode rows=2/);
  assert.match(first, /added Conversation\.requestedLlm rows=2/);
  assert.match(first, /added Conversation\.modelProfile rows=2/);
  assert.match(first, /added AgentSessionState\.cancelCutoffAt/);

  const second = run();
  assert.doesNotMatch(second, /added Conversation\.(autoMode|requestedLlm|modelProfile)\b/);
  assert.doesNotMatch(second, /added AgentSessionState\.cancelCutoffAt\b/);
  assert.match(second, /ok Conversation\.autoMode/);
  assert.match(second, /ok AgentSessionState\.cancelCutoffAt/);

  const check = new DatabaseSync(legacy);
  try {
    const count = (check.prepare(`SELECT COUNT(*) AS n FROM "Conversation"`).get() as { n: number }).n;
    assert.equal(Number(count), 2, "补列不能动行数");
    const columns = new Set(
      (check.prepare(`SELECT name FROM pragma_table_info('Conversation')`).all() as Array<{ name: string }>).map((r) => r.name),
    );
    for (const [, column] of added.filter(([table]) => table === "Conversation")) {
      assert.ok(columns.has(column), `Conversation.${column}`);
    }
    const stateColumns = new Set(
      (check.prepare(`SELECT name FROM pragma_table_info('AgentSessionState')`).all() as Array<{ name: string }>).map(
        (r) => r.name,
      ),
    );
    assert.ok(stateColumns.has("cancelCutoffAt"));
  } finally {
    check.close();
  }
});
