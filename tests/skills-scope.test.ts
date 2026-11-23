import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { PrismaClient } from "@prisma/client";
import type {
  countByScope as CountByScope,
  createSkill as CreateSkill,
  deleteSkill as DeleteSkill,
  getSkill as GetSkill,
  listSkills as ListSkills,
  seedOfficialSkills as SeedOfficialSkills,
  updateSkill as UpdateSkill,
} from "../src/lib/skills/service";

/**
 * 技能来源隔离走真库。和 skills-crud 一样自建临时 SQLite —— 干净检出没有
 * `.env` 时也能跑，跑完即删，不碰任何人的 dev.db。
 */
const tmpBase = existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-skills-scope-"));
const dbFile = join(testDirectory, "skills.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOMNI_TEST_MODE = "1";

const ALICE = "test-skill-scope-alice";
const BOB = "test-skill-scope-bob";

let prisma: PrismaClient;
let countByScope: typeof CountByScope;
let createSkill: typeof CreateSkill;
let deleteSkill: typeof DeleteSkill;
let getSkill: typeof GetSkill;
let listSkills: typeof ListSkills;
let seedOfficialSkills: typeof SeedOfficialSkills;
let updateSkill: typeof UpdateSkill;

async function ensureUser(id: string) {
  await prisma.user.upsert({
    where: { id },
    update: {},
    create: { id, nickname: `测试用户 ${id}`, orgName: "测试机构", phone: `138${id.length}111111` },
  });
}

async function cleanMine() {
  await prisma.skill.deleteMany({ where: { scope: "mine", ownerUserId: { in: [ALICE, BOB] } } });
}

describe("技能来源隔离", () => {
  before(async () => {
    const { DatabaseSync } = await import("node:sqlite");
    new DatabaseSync(dbFile).close();
    execFileSync(
      process.execPath,
      [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"],
      { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" },
    );
    const db = await import("../src/lib/db");
    prisma = db.prisma;
    const service = await import("../src/lib/skills/service");
    countByScope = service.countByScope;
    createSkill = service.createSkill;
    deleteSkill = service.deleteSkill;
    getSkill = service.getSkill;
    listSkills = service.listSkills;
    seedOfficialSkills = service.seedOfficialSkills;
    updateSkill = service.updateSkill;

    await ensureUser(ALICE);
    await ensureUser(BOB);
    await cleanMine();
    await seedOfficialSkills();
  });

  after(async () => {
    await cleanMine().catch(() => undefined);
    await prisma?.$disconnect().catch(() => undefined);
    try {
      rmSync(testDirectory, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("官方目录镜像成 101 条，scope 全部是 official 且 ownerUserId 为空", async () => {
    const count = await prisma.skill.count({ where: { scope: "official" } });
    assert.equal(count, 101);
    const withOwner = await prisma.skill.count({ where: { scope: "official", NOT: { ownerUserId: "" } } });
    assert.equal(withOwner, 0);
  });

  it("游客只看到官方 101 条，看不到任何人的 mine", async () => {
    await createSkill({ ownerUserId: ALICE, name: "Alice Private" });
    const official = await listSkills({ scope: "official", ownerUserId: null });
    assert.equal(official.length, 101);
    assert.ok(official.every((s) => s.scope === "official" && s.readOnly));

    const mine = await listSkills({ scope: "mine", ownerUserId: null });
    assert.equal(mine.length, 0);
  });

  it("countByScope 四来源自洽：official 101 + 自己的 mine", async () => {
    const counts = await countByScope(ALICE);
    assert.equal(counts.official, 101);
    assert.equal(counts.mine, 1);
    assert.equal(counts.team, 0);
    assert.equal(counts.community, 0);
    assert.equal(counts.all, counts.official + counts.mine + counts.team + counts.community);

    const guest = await countByScope(null);
    assert.equal(guest.official, 101);
    assert.equal(guest.mine, 0);
  });

  it("official 只读：改/删都返回 403 官方技能不可修改", async () => {
    const official = await prisma.skill.findFirstOrThrow({ where: { scope: "official" } });

    const patched = await updateSkill({ id: official.id, ownerUserId: ALICE, name: "Hacked" });
    assert.equal(patched.ok, false);
    if (patched.ok) return;
    assert.equal(patched.status, 403);
    assert.equal(patched.message, "官方技能不可修改");

    const deleted = await deleteSkill({ id: official.id, ownerUserId: ALICE });
    assert.equal(deleted.ok, false);
    if (deleted.ok) return;
    assert.equal(deleted.status, 403);

    const still = await prisma.skill.count({ where: { scope: "official" } });
    assert.equal(still, 101);
  });

  it("别人的 mine 对当前用户视为不存在（读不到、改不了、删不掉）", async () => {
    const bobSkill = await createSkill({ ownerUserId: BOB, name: "Bob Secret" });
    assert.equal(bobSkill.ok, true);
    if (!bobSkill.ok) return;

    assert.equal(await getSkill({ id: bobSkill.skill.id, ownerUserId: ALICE }), null);

    const patched = await updateSkill({ id: bobSkill.skill.id, ownerUserId: ALICE, name: "Nope" });
    assert.equal(patched.ok, false);
    if (patched.ok) return;
    assert.equal(patched.status, 404);

    const deleted = await deleteSkill({ id: bobSkill.skill.id, ownerUserId: ALICE });
    assert.equal(deleted.ok, false);
    if (deleted.ok) return;
    assert.equal(deleted.status, 404);

    const alive = await getSkill({ id: bobSkill.skill.id, ownerUserId: BOB });
    assert.equal(alive?.name, "Bob Secret");
  });

  it("scope=mine 列表只给本人，scope=all 给官方 + 本人", async () => {
    const aliceList = await listSkills({ scope: "mine", ownerUserId: ALICE });
    assert.ok(aliceList.length >= 1);
    assert.ok(aliceList.every((s) => s.scope === "mine"));

    const all = await listSkills({ scope: "all", ownerUserId: ALICE });
    assert.equal(all.filter((s) => s.scope === "official").length, 101);
    assert.equal(all.filter((s) => s.scope === "mine").length, aliceList.length);

    const guestAll = await listSkills({ scope: "all", ownerUserId: null });
    assert.equal(guestAll.filter((s) => s.scope === "mine").length, 0);
  });

  it("分类与关键词过滤生效，关键词覆盖名称/描述/标签", async () => {
    const created = await createSkill({
      ownerUserId: ALICE,
      name: "Tiny Pipeline",
      description: "turns fastq into counts",
      category: "Transcriptomics",
      tags: ["fastq_qc_stats"],
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const byCategory = await listSkills({ scope: "mine", ownerUserId: ALICE, category: "Transcriptomics" });
    assert.equal(byCategory.length, 1);

    const byTag = await listSkills({ scope: "mine", ownerUserId: ALICE, q: "fastq_qc_stats" });
    assert.equal(byTag.length, 1);
    assert.equal(byTag[0].id, created.skill.id);

    const none = await listSkills({ scope: "mine", ownerUserId: ALICE, q: "no-such-token" });
    assert.equal(none.length, 0);

    const officialHit = await listSkills({ scope: "official", ownerUserId: null, q: "clinicaltrials" });
    assert.ok(officialHit.length >= 1);
    assert.ok(officialHit.every((s) => s.scope === "official"));
  });

  it("getSkill 支持按 slug 取官方行，也支持 scope+slug 取本人 mine", async () => {
    const official = await getSkill({ slug: "clinical-trial-design-simulation" });
    assert.equal(official?.scope, "official");

    const mine = await createSkill({ ownerUserId: ALICE, name: "Slug Lookup" });
    assert.equal(mine.ok, true);
    if (!mine.ok) return;
    const bySlug = await getSkill({ scope: "mine", slug: mine.skill.slug, ownerUserId: ALICE });
    assert.equal(bySlug?.id, mine.skill.id);
    assert.equal(await getSkill({ scope: "mine", slug: mine.skill.slug, ownerUserId: BOB }), null);
  });

  it("重复 seed 幂等：官方计数保持 101", async () => {
    const first = await seedOfficialSkills();
    const second = await seedOfficialSkills();
    assert.equal(first, 101);
    assert.equal(second, 101);
    assert.equal(await prisma.skill.count({ where: { scope: "official" } }), 101);
  });

  it("别名技能以规范 slug 入库，aliasOf 指回上游旧名", async () => {
    const row = await prisma.skill.findFirst({ where: { scope: "official", slug: "bioagent-create-skill" } });
    assert.ok(row);
    assert.equal(row?.aliasOf, "phylo-create-skill");
    const legacy = await prisma.skill.findFirst({ where: { scope: "official", slug: "phylo-create-skill" } });
    assert.equal(legacy, null);
  });
});
