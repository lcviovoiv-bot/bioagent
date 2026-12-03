import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";
import type { createProject as CreateProject, PROJECT_NAME_MAX as ProjectNameMax } from "../src/lib/projects/create";

/**
 * P1-1: creating a project must never 405, never create a nameless project, and
 * never let one user hold two projects with the same visible name.
 */

const tmpBase = existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-projects-"));
const dbFile = join(testDirectory, "projects.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOMNI_TEST_MODE = "1";

const suffix = randomUUID().slice(0, 8);
const OWNER = `u-owner-${suffix}`;
const OTHER = `u-other-${suffix}`;

let prisma: PrismaClient;
let createProject: typeof CreateProject;
let PROJECT_NAME_MAX: typeof ProjectNameMax;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  const db = await import("../src/lib/db");
  prisma = db.prisma;
  const mod = await import("../src/lib/projects/create");
  createProject = mod.createProject;
  PROJECT_NAME_MAX = mod.PROJECT_NAME_MAX;

  for (const [id, phone] of [
    [OWNER, `139${String(Date.now()).slice(-8)}`],
    [OTHER, `138${String(Date.now()).slice(-8)}`],
  ] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "test", phone, wallet: { create: { availableFen: 0, frozenFen: 0 } } },
    });
  }
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(testDirectory, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe("createProject", () => {
  it("rejects an empty or whitespace-only name instead of creating ' '", async () => {
    assert.deepEqual(await createProject({ userId: OWNER, name: "" }), { ok: false, reason: "empty" });
    assert.deepEqual(await createProject({ userId: OWNER, name: "   " }), { ok: false, reason: "empty" });
  });

  it("trims the name it stores", async () => {
    const result = await createProject({ userId: OWNER, name: "  RNA-seq  " });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.name, "RNA-seq");
    const row = await prisma.project.findFirstOrThrow({ where: { id: result.id } });
    assert.equal(row.name, "RNA-seq", "the stored name has no surrounding spaces");
  });

  it("treats case and inner whitespace as the same name for one user", async () => {
    await createProject({ userId: OWNER, name: "Atlas QC" });
    const dup = await createProject({ userId: OWNER, name: "  atlas   qc " });
    assert.deepEqual(dup, { ok: false, reason: "duplicate" });
    const exact = await createProject({ userId: OWNER, name: "Atlas QC" });
    assert.deepEqual(exact, { ok: false, reason: "duplicate" });
  });

  it("lets a different user own the same name", async () => {
    const first = await createProject({ userId: OWNER, name: "Shared name" });
    const second = await createProject({ userId: OTHER, name: "Shared name" });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true, "duplicates are scoped per user, not globally");
  });

  it(`accepts exactly ${PROJECT_NAME_MAX} characters and refuses one more`, async () => {
    const atLimit = "x".repeat(PROJECT_NAME_MAX);
    const ok = await createProject({ userId: OWNER, name: atLimit });
    assert.equal(ok.ok, true);
    const tooLong = await createProject({ userId: OTHER, name: "y".repeat(PROJECT_NAME_MAX + 1) });
    assert.deepEqual(tooLong, { ok: false, reason: "too_long" });
  });

  it("keeps the description, trimmed, and returns it", async () => {
    const result = await createProject({ userId: OTHER, name: "Described", description: "  paired-end WGS  " });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.description, "paired-end WGS");
  });
});
