import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import { mkdir, rm, writeFile } from "fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

/**
 * The read path of `profileJson`: one file, one row count.
 *
 * A reader must quote the profile written at upload time, compute it exactly
 * once when it is missing, and never throw when the stored JSON is garbage.
 */

const testDirectory = mkdtempSync(join(tmpdir(), "profile-cache-"));
const dbFile = join(testDirectory, "fixture.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;

/**
 * Every run gets its own blob subtree. The blobs root is hardcoded to
 * `process.cwd()/blobs` across the app (src/lib/files.ts and friends), so the
 * directory cannot be moved into the temp folder. With a fixed id, a previous
 * run's `after()` cleanup can delete the CSV that the next run is reading, and
 * the failure looks like a data problem rather than a collision.
 */
const RUN_ID = `${process.pid}-${Date.now().toString(36)}`;
const UID = `u-profile-cache-${RUN_ID}`;
const PID = `p-profile-cache-${RUN_ID}`;
const BLOBS = join(process.cwd(), "blobs", UID, PID, "in");

// Header + 3 data rows, comma separated.
const CSV = ["gene,log2FoldChange,padj", "Tp53,1.2,0.001", "Myc,-0.8,0.02", "Actb,0.1,0.9"].join("\n") + "\n";
const CSV_ROWS = 3;
const CSV_COLS = 3;

let cleanId = "";
let dirtyId = "";

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const fixture = new DatabaseSync(dbFile);
  fixture.exec("PRAGMA user_version=0");
  fixture.close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate", "--accept-data-loss"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });

  await mkdir(BLOBS, { recursive: true });
  await writeFile(join(BLOBS, "clean.csv"), CSV, "utf8");
  await writeFile(join(BLOBS, "dirty.tsv"), "gene\tgroup\nG1\tctrl\nG2\ttreat\n", "utf8");

  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: UID,
      nickname: "profile-cache",
      orgName: "x",
      phone: "13900000712",
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  await prisma.project.create({ data: { id: PID, userId: UID, name: "p" } });

  const clean = await prisma.projectFile.create({
    data: {
      projectId: PID,
      kind: "table",
      name: "clean.csv",
      relPath: `${UID}/${PID}/in/clean.csv`,
      size: CSV.length,
      profileJson: "",
    },
  });
  cleanId = clean.id;
  const dirty = await prisma.projectFile.create({
    data: {
      projectId: PID,
      kind: "metadata",
      name: "dirty.tsv",
      relPath: `${UID}/${PID}/in/dirty.tsv`,
      size: 26,
      profileJson: "{not json",
    },
  });
  dirtyId = dirty.id;
  await prisma.$disconnect();
});

after(async () => {
  await (await import("../src/lib/db")).prisma.$disconnect();
  await rm(join(process.cwd(), "blobs", UID), { recursive: true, force: true }).catch(() => undefined);
  await rm(dbFile, { force: true });
  await rm(`${dbFile}-journal`, { force: true });
  await rm(testDirectory, { recursive: true, force: true });
});

describe("profileJson read path", () => {
  it("computes once, persists, and then serves the cache", async () => {
    const { profileForProjectFile } = await import("../src/lib/data/profile-cache");
    const { prisma } = await import("../src/lib/db");

    const first = await profileForProjectFile({
      id: cleanId,
      name: "clean.csv",
      relPath: `${UID}/${PID}/in/clean.csv`,
      profileJson: "",
    });
    assert.equal(first.source, "computed");
    assert.equal(first.profile?.rows, CSV_ROWS);
    assert.equal(first.profile?.cols, CSV_COLS);

    const persisted = await prisma.projectFile.findUnique({ where: { id: cleanId }, select: { profileJson: true } });
    assert.ok(persisted?.profileJson, "a computed profile must be written back to the same row");
    assert.equal(JSON.parse(persisted!.profileJson!).rows, CSV_ROWS);

    // Removing the bytes proves the second read does not recompute: a recompute
    // would now fail, while a cache hit still answers with the same numbers.
    await rm(join(BLOBS, "clean.csv"), { force: true });
    const row = await prisma.projectFile.findUnique({ where: { id: cleanId } });
    const second = await profileForProjectFile(row!);
    assert.equal(second.source, "cache");
    assert.equal(second.profile?.rows, first.profile?.rows);
    assert.equal(second.profile?.cols, first.profile?.cols);
  });

  it("degrades a corrupt cache to unavailable without throwing or overwriting it", async () => {
    const { profileForProjectFile } = await import("../src/lib/data/profile-cache");
    const { prisma } = await import("../src/lib/db");
    const row = await prisma.projectFile.findUnique({ where: { id: dirtyId } });
    const out = await profileForProjectFile(row!);
    assert.equal(out.source, "unavailable");
    assert.equal(out.profile, null);
    const after = await prisma.projectFile.findUnique({ where: { id: dirtyId }, select: { profileJson: true } });
    assert.equal(after?.profileJson, "{not json");
  });
});
