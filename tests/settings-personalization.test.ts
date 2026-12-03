import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";
import type {
  readPersonalization as Read,
  savePersonalization as Save,
  DEFAULT_PERSONALIZATION as Defaults,
} from "../src/lib/settings/personalization";

/**
 * W7: the settings page used to write each control separately, so changing two
 * things in a row kept only the last one. Everything is now one object: a
 * partial save merges onto what is already stored, never onto defaults.
 */

const tmpBase = existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-personalization-"));
const dbFile = join(testDirectory, "personalization.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOMNI_TEST_MODE = "1";

const UID = `u-pref-${randomUUID().slice(0, 8)}`;

let prisma: PrismaClient;
let readPersonalization: typeof Read;
let savePersonalization: typeof Save;
let DEFAULTS: typeof Defaults;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  const db = await import("../src/lib/db");
  prisma = db.prisma;
  const mod = await import("../src/lib/settings/personalization");
  readPersonalization = mod.readPersonalization;
  savePersonalization = mod.savePersonalization;
  DEFAULTS = mod.DEFAULT_PERSONALIZATION;

  await prisma.user.create({
    data: {
      id: UID,
      nickname: "pref",
      orgName: "test",
      phone: `137${String(Date.now()).slice(-8)}`,
      wallet: { create: { availableFen: 0, frozenFen: 0 } },
    },
  });
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(testDirectory, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

async function status(promise: Promise<unknown>): Promise<number> {
  try {
    await promise;
    return 200;
  } catch (error) {
    return (error as { status?: number }).status ?? 500;
  }
}

describe("personalization: one object, no partial-overwrite", () => {
  it("returns defaults before anything is saved", async () => {
    assert.deepEqual(await readPersonalization(UID), DEFAULTS);
  });

  it("keeps both values when two settings are changed in sequence", async () => {
    // The reported bug: change code language, then image format, and only the
    // second one survives.
    await savePersonalization(UID, { codeLang: "r" });
    await savePersonalization(UID, { imageFormat: "svg" });
    const after = await readPersonalization(UID);
    assert.equal(after.codeLang, "r", "the first change is not reverted");
    assert.equal(after.imageFormat, "svg");
  });

  it("does not reset untouched keys to their defaults on a partial save", async () => {
    await savePersonalization(UID, { instructions: ["先做质控", "结果给中文"], autoReview: false });
    await savePersonalization(UID, { theme: "modern" });
    const after = await readPersonalization(UID);
    assert.deepEqual(after.instructions, ["先做质控", "结果给中文"]);
    assert.equal(after.autoReview, false);
    assert.equal(after.theme, "modern");
    assert.equal(after.codeLang, "r", "still what the earlier case set");
  });

  it("survives a reload: the same values come back through a fresh read", async () => {
    const written = await savePersonalization(UID, {
      codeLang: "python",
      imageFormat: "png",
      theme: "classic",
      reuseLast: true,
      subAgents: false,
    });
    const reread = await readPersonalization(UID);
    assert.deepEqual(reread, written);
  });

  it("rejects unknown keys with 400 instead of silently dropping them", async () => {
    assert.equal(await status(savePersonalization(UID, { themeMode: "dark" })), 400);
  });

  it("rejects a value outside the allowed set", async () => {
    assert.equal(await status(savePersonalization(UID, { codeLang: "rust" })), 400);
    assert.equal(await status(savePersonalization(UID, { imageFormat: "jpeg" })), 400);
    assert.equal(await status(savePersonalization(UID, { theme: "neon" })), 400);
  });

  it("rejects a non-boolean switch value", async () => {
    assert.equal(await status(savePersonalization(UID, { autoReview: "yes" })), 400);
  });

  it("trims instruction entries and drops empty ones", async () => {
    const saved = await savePersonalization(UID, { instructions: ["  加中文注释  ", "", "   "] });
    assert.deepEqual(saved.instructions, ["加中文注释"]);
  });

  it("recovers from a corrupt instructionsJson column", async () => {
    await prisma.userPreference.update({ where: { userId: UID }, data: { instructionsJson: "not json" } });
    const recovered = await readPersonalization(UID);
    assert.deepEqual(recovered.instructions, [], "a bad row must not break the settings page");
  });
});
