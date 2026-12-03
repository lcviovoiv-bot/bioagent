/**
 * 对齐报告第 ⑨ 项 · 技能检索补验（2026-11-27）。
 *
 * 判据（来自 docs/biomni-parity/PARITY-ITEM9-VERIFICATION-20261127.md）：
 *   1. 目录条数 == 数据源启用条数（不写死 101）；
 *   2. 按 id 命中、按 name 大小写不敏感命中、未知/空白返回 null；
 *   3. 目录条目能被引擎真正加载：slug → detailId → 非空 SKILL.md 正文；
 *   4. `GET /experimental/skills` 端到端返回完整目录（不是空列表）；
 *   5. `POST .../messages` 带未知 skill → 404 skill_not_found，且不落任何消息（无副作用）。
 *
 * 第 4/5 条需要真实路由 + sqlite，沿用 tests/api-v1-task-lifecycle.test.ts 的
 * temp-db + `prisma db push --skip-generate` 方式（只用已生成的 client，不跑 generate）。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BIOAGENT_SKILLS } from "../src/lib/biomni/skills-index";
import { getSkillMarkdown } from "../src/lib/biomni/skills-content";
import { deploymentSkills, resolveDeploymentSkill } from "../src/lib/api-keys/skills";
import { attachedSkillContext } from "../src/lib/agent/scientific-dialogue";

const enabledRows = BIOAGENT_SKILLS.filter((s) => s.enabled);

describe("技能目录（纯函数）", () => {
  it("目录条数由数据源决定，且 id 唯一", () => {
    const listed = deploymentSkills();
    assert.equal(listed.length, enabledRows.length);
    assert.ok(listed.length > 0, "catalog must not be empty");
    assert.equal(new Set(listed.map((s) => s.id)).size, listed.length, "ids must be unique");
    for (const skill of listed) {
      assert.equal(skill.type, "skill");
      assert.equal(skill.owner_type, "system");
      assert.ok(skill.id.length > 0 && skill.name.length > 0);
      assert.ok(skill.category.length > 0);
    }
  });

  it("每一条都能按 id 命中，且 name 大小写不敏感命中", () => {
    const listed = deploymentSkills();
    for (const skill of listed) {
      assert.equal(resolveDeploymentSkill(skill.id)?.id, skill.id, `id miss: ${skill.id}`);
      assert.equal(resolveDeploymentSkill(skill.name.toUpperCase())?.id, skill.id, `name miss: ${skill.name}`);
      assert.equal(resolveDeploymentSkill(`  ${skill.id}  `)?.id, skill.id, `trim miss: ${skill.id}`);
    }
    assert.equal(resolveDeploymentSkill("item9-definitely-not-a-skill"), null);
    assert.equal(resolveDeploymentSkill(""), null);
    assert.equal(resolveDeploymentSkill("   "), null);
    assert.equal(resolveDeploymentSkill(null), null);
    assert.equal(resolveDeploymentSkill(undefined), null);
  });

  it("禁用行不会出现在目录里，也不会被解析", () => {
    const listed = new Set(deploymentSkills().map((s) => s.id));
    for (const row of BIOAGENT_SKILLS) {
      if (!row.enabled) {
        assert.equal(listed.has(row.id), false);
        assert.equal(resolveDeploymentSkill(row.id), null);
      }
    }
  });

  it("每个目录条目都能加载到非空 SKILL.md 正文（引擎侧真读文件）", () => {
    let withBody = 0;
    for (const skill of deploymentSkills()) {
      const meta = BIOAGENT_SKILLS.find((s) => s.id === skill.id);
      assert.ok(meta, `meta missing: ${skill.id}`);
      assert.ok(meta.detailId, `detailId missing: ${skill.id}`);
      const body = getSkillMarkdown(meta.detailId).trim();
      assert.ok(body.length > 0, `empty SKILL.md body: ${skill.id} (${meta.detailId})`);
      withBody += 1;
    }
    assert.equal(withBody, deploymentSkills().length);
  });

  it("引擎把 slug 解析成 SKILL.md 并放进本轮上下文（不是只认 chip）", () => {
    const first = deploymentSkills()[0];
    const block = attachedSkillContext([first.id]);
    assert.ok(block.includes(`### Attached Skill: ${first.id}`), "slug header missing");
    const meta = BIOAGENT_SKILLS.find((s) => s.id === first.id)!;
    const bodyHead = getSkillMarkdown(meta.detailId).trim().slice(0, 80);
    assert.ok(bodyHead.length > 0);
    assert.ok(block.includes(bodyHead), "SKILL.md body not attached to the turn context");
    // 未知名不会伪造正文，只给一句显式缺失说明。
    const unknown = attachedSkillContext(["item9-definitely-not-a-skill"]);
    assert.ok(unknown.includes("No local skill body is available"));
  });
});

describe("GET /experimental/skills + POST messages 未知 skill", () => {
  const directory = mkdtempSync(join(tmpdir(), "item9-skills-"));
  const dbFile = join(directory, "item9.db");
  process.env.NODE_ENV = "test";
  process.env.BIOMNI_TEST_MODE = "1";
  process.env.BIOMNI_CONTROL_PROXY = "0";
  process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");
  process.env.BIOMNI_MAINTENANCE = "0";
  delete process.env.BIOMNI_AGENT_PROTOCOL;

  const OWNER = "u-item9-owner";
  let apiKey = "";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any;
  let skillsRoute: typeof import("../src/app/api/v1/experimental/skills/route");
  let messagesRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/messages/route");
  let conversationId = "";

  before(async () => {
    new DatabaseSync(dbFile).close();
    execFileSync(
      process.execPath,
      [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
      { env: { ...process.env }, stdio: "pipe" },
    );
    const { PrismaClient } = await import("@prisma/client");
    prisma = new PrismaClient();
    await prisma.user.create({
      data: {
        id: OWNER,
        nickname: OWNER,
        orgName: "item9",
        phone: "13900009109",
        wallet: { create: { availableFen: 50_000, frozenFen: 0 } },
      },
    });
    const { generateApiKey } = await import("../src/lib/api-keys/key");
    const key = generateApiKey();
    apiKey = key.plaintext;
    await prisma.apiKey.create({
      data: {
        userId: OWNER,
        name: "item9",
        prefix: key.prefix,
        keyHash: key.keyHash,
        scopes: "tasks:read tasks:write",
      },
    });
    const conversation = await prisma.conversation.create({ data: { userId: OWNER, title: "item9" } });
    conversationId = conversation.id;
    skillsRoute = await import("../src/app/api/v1/experimental/skills/route");
    messagesRoute = await import("../src/app/api/v1/experimental/tasks/[id]/messages/route");
  });

  after(async () => {
    await prisma?.$disconnect?.();
    try { rmSync(directory, { recursive: true, force: true }); } catch { /* sqlite handle */ }
  });

  function request(url: string, init: { method?: string; body?: unknown } = {}): Request {
    const headers = new Headers({ authorization: `Bearer ${apiKey}` });
    if (init.body !== undefined) headers.set("content-type", "application/json");
    return new Request("http://localhost" + url, {
      method: init.method ?? "GET",
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  }

  it("列表接口返回完整目录（条数 == 数据源启用条数）", async () => {
    const response = await skillsRoute.GET(request("/api/v1/experimental/skills"));
    assert.equal(response.status, 200, await response.clone().text());
    const body = (await response.json()) as { type: string; data: Array<{ id: string }>; has_more: boolean };
    assert.equal(body.type, "list");
    assert.equal(body.has_more, false);
    assert.equal(body.data.length, enabledRows.length);
    assert.deepEqual(body.data.map((s) => s.id).sort(), enabledRows.map((s) => s.id).sort());
  });

  it("未知 skill 被 404 skill_not_found 拒绝，且不落消息（无副作用）", async () => {
    const before = await prisma.message.count({ where: { conversationId } });
    const response = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${conversationId}/messages`, {
        method: "POST",
        body: { content: "run something", skill: "item9-definitely-not-a-skill" },
      }),
      { params: Promise.resolve({ id: conversationId }) },
    );
    assert.equal(response.status, 404, await response.clone().text());
    const body = (await response.json()) as { error?: { code?: string } };
    assert.equal(body.error?.code, "skill_not_found");
    const after = await prisma.message.count({ where: { conversationId } });
    assert.equal(after, before, "a rejected skill must not append a message");
  });
});
