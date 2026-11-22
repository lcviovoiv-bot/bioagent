import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { PrismaClient } from "@prisma/client";
import type {
  createSkill as CreateSkill,
  deleteSkill as DeleteSkill,
  duplicateSkill as DuplicateSkill,
  getSkill as GetSkill,
  parseSkillBody as ParseSkillBody,
  slugify as Slugify,
  updateSkill as UpdateSkill,
  seedOfficialSkills as SeedOfficialSkills,
} from "../src/lib/skills/service";

/**
 * 技能 CRUD 走真库。之前的写法直接 `import { prisma }`，要求仓库根有 `.env`
 * 里的 DATABASE_URL —— 干净检出上整块被 cancel（DATABASE_URL not found），
 * 等于门禁形同虚设。现在自己起一个临时 SQLite，跑完即删。
 */
const tmpBase = existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-skills-crud-"));
const dbFile = join(testDirectory, "skills.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOMNI_TEST_MODE = "1";

const OWNER = "test-skill-owner-crud";
const OTHER = "test-skill-owner-other";

let prisma: PrismaClient;
let createSkill: typeof CreateSkill;
let deleteSkill: typeof DeleteSkill;
let duplicateSkill: typeof DuplicateSkill;
let getSkill: typeof GetSkill;
let parseSkillBody: typeof ParseSkillBody;
let slugify: typeof Slugify;
let updateSkill: typeof UpdateSkill;
let seedOfficialSkills: typeof SeedOfficialSkills;

async function ensureUser(id: string) {
  await prisma.user.upsert({
    where: { id },
    update: {},
    create: { id, nickname: `测试用户 ${id}`, orgName: "测试机构", phone: `139${id.length}000000` },
  });
}

async function cleanMine() {
  await prisma.skill.deleteMany({ where: { scope: "mine", ownerUserId: { in: [OWNER, OTHER] } } });
}

describe("技能 CRUD", () => {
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
    createSkill = service.createSkill;
    deleteSkill = service.deleteSkill;
    duplicateSkill = service.duplicateSkill;
    getSkill = service.getSkill;
    parseSkillBody = service.parseSkillBody;
    slugify = service.slugify;
    updateSkill = service.updateSkill;
    seedOfficialSkills = service.seedOfficialSkills;

    await ensureUser(OWNER);
    await ensureUser(OTHER);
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

  it("slugify 把名称压成 kebab-case，中文名回落到 skill", () => {
    assert.equal(slugify("My QC Skill!"), "my-qc-skill");
    assert.equal(slugify("  RNA---seq  "), "rna-seq");
    assert.equal(slugify("批量质控"), "skill");
    assert.equal(slugify("A".repeat(120)).length, 64);
  });

  it("名称不能为空时返回 400 中文文案", async () => {
    const result = await createSkill({ ownerUserId: OWNER, name: "   " });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.reason, "invalid_name");
    assert.equal(result.status, 400);
    assert.equal(result.message, "名称不能为空");
  });

  it("新建落在 mine，标签写进 SKILL.md front-matter 且能读回", async () => {
    const created = await createSkill({
      ownerUserId: OWNER,
      name: "My QC Skill",
      description: "质控流程",
      category: "Data Analysis",
      tags: ["rnaseq", " QC ", "rnaseq"],
      prompt: "## 步骤\n1. fastqc",
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(created.skill.scope, "mine");
    assert.equal(created.skill.slug, "my-qc-skill");
    assert.equal(created.skill.readOnly, false);
    assert.deepEqual(created.skill.tags, ["rnaseq", "QC"]);
    assert.equal(created.skill.prompt, "## 步骤\n1. fastqc");
    assert.match(created.skill.body, /^---\ntags: rnaseq, QC\n---\n/);

    const fetched = await getSkill({ id: created.skill.id, ownerUserId: OWNER });
    assert.equal(fetched?.name, "My QC Skill");
    assert.deepEqual(fetched?.tags, ["rnaseq", "QC"]);
  });

  it("同名再建时 slug 自动递增为 -2", async () => {
    const again = await createSkill({ ownerUserId: OWNER, name: "My QC Skill" });
    assert.equal(again.ok, true);
    if (!again.ok) return;
    assert.equal(again.skill.slug, "my-qc-skill-2");
  });

  it("parseSkillBody 对没有 front-matter 的正文原样返回", () => {
    const parsed = parseSkillBody("just text");
    assert.deepEqual(parsed.tags, []);
    assert.equal(parsed.prompt, "just text");
  });

  it("更新只作用于自己的行，名称/描述/标签/正文都能改", async () => {
    const created = await createSkill({ ownerUserId: OWNER, name: "Edit Me", tags: ["a"] });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const updated = await updateSkill({
      id: created.skill.id,
      ownerUserId: OWNER,
      name: "Edited",
      description: "新描述",
      category: "Literature",
      tags: ["b", "c"],
      prompt: "新正文",
    });
    assert.equal(updated.ok, true);
    if (!updated.ok) return;
    assert.equal(updated.skill.name, "Edited");
    assert.equal(updated.skill.description, "新描述");
    assert.equal(updated.skill.category, "Literature");
    assert.deepEqual(updated.skill.tags, ["b", "c"]);
    assert.equal(updated.skill.prompt, "新正文");
  });

  it("把名称清空做更新会被拒绝", async () => {
    const created = await createSkill({ ownerUserId: OWNER, name: "Keep Name" });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const updated = await updateSkill({ id: created.skill.id, ownerUserId: OWNER, name: "  " });
    assert.equal(updated.ok, false);
    if (updated.ok) return;
    assert.equal(updated.status, 400);
  });

  it("删除自己的技能后可查不到，重复删除返回 404", async () => {
    const created = await createSkill({ ownerUserId: OWNER, name: "Delete Me" });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const first = await deleteSkill({ id: created.skill.id, ownerUserId: OWNER });
    assert.deepEqual(first, { ok: true });
    assert.equal(await getSkill({ id: created.skill.id, ownerUserId: OWNER }), null);

    const second = await deleteSkill({ id: created.skill.id, ownerUserId: OWNER });
    assert.equal(second.ok, false);
    if (second.ok) return;
    assert.equal(second.status, 404);
    assert.equal(second.message, "技能不存在");
  });

  it("复制官方技能得到自己的 mine 副本，再复制 slug 递增", async () => {
    await seedOfficialSkills();
    const official = await prisma.skill.findFirstOrThrow({
      where: { scope: "official", slug: "clinical-trial-design-simulation" },
    });

    const copy1 = await duplicateSkill({ sourceId: official.id, ownerUserId: OWNER });
    assert.equal(copy1.ok, true);
    if (!copy1.ok) return;
    assert.equal(copy1.skill.scope, "mine");
    assert.equal(copy1.skill.ownerUserId, OWNER);
    assert.equal(copy1.skill.slug, official.slug);
    assert.equal(copy1.skill.name, `${official.name}（副本）`);
    assert.equal(copy1.skill.category, official.category);
    assert.equal(copy1.skill.description, official.description);

    const copy2 = await duplicateSkill({ sourceId: official.id, ownerUserId: OWNER });
    assert.equal(copy2.ok, true);
    if (!copy2.ok) return;
    assert.equal(copy2.skill.slug, `${official.slug}-2`);
    assert.equal(copy2.skill.name, `${official.name}（副本 2）`);

    const en = await duplicateSkill({ sourceId: official.id, ownerUserId: OWNER, locale: "en" });
    assert.equal(en.ok, true);
    if (!en.ok) return;
    assert.match(en.skill.name, /\(copy\)$/);
  });

  it("不能复制别人的 mine，也不能复制不存在的 id", async () => {
    const mine = await createSkill({ ownerUserId: OTHER, name: "Other Private" });
    assert.equal(mine.ok, true);
    if (!mine.ok) return;

    const stolen = await duplicateSkill({ sourceId: mine.skill.id, ownerUserId: OWNER });
    assert.equal(stolen.ok, false);
    if (stolen.ok) return;
    assert.equal(stolen.status, 404);

    const missing = await duplicateSkill({ sourceId: "does-not-exist", ownerUserId: OWNER });
    assert.equal(missing.ok, false);
    if (missing.ok) return;
    assert.equal(missing.status, 404);
  });
});
