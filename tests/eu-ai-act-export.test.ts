import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { attachAiExportDeclaration } from "../src/lib/runtime/eu-ai-act-export";
import { EU_EXPORT_DECLARATION_FILENAME } from "../src/lib/runtime/eu-ai-act-view";

async function withTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "biogenius-eu-export-"));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("with the controls off the export directory is left untouched", async () => {
  await withTempDir(async (root) => {
    const out = join(root, "out");
    await mkdir(out, { recursive: true });
    await writeFile(join(out, "report.tsv"), "gene\tlog2fc\n", "utf8");
    assert.equal(await attachAiExportDeclaration(out, false), null);
    assert.deepEqual(await readdir(out), ["report.tsv"]);
  });
});

test("with the controls on the declaration lands inside the package", async () => {
  await withTempDir(async (root) => {
    const out = join(root, "out");
    await mkdir(out, { recursive: true });
    await writeFile(join(out, "report.tsv"), "gene\tlog2fc\n", "utf8");
    const at = new Date("2026-11-10T01:00:00.000Z");
    assert.equal(await attachAiExportDeclaration(out, true, at), EU_EXPORT_DECLARATION_FILENAME);
    const names = await readdir(out);
    assert.ok(names.includes(EU_EXPORT_DECLARATION_FILENAME));
    assert.ok(names.includes("report.tsv"), "the delivered artifacts are still present");
    const text = await readFile(join(out, EU_EXPORT_DECLARATION_FILENAME), "utf8");
    assert.ok(text.includes("AI GENERATED CONTENT DECLARATION"));
    assert.ok(text.includes("AI 生成内容声明"));
    assert.ok(text.includes("2026-11-10T01:00:00.000Z"));
  });
});

test("a missing export directory cannot be fabricated from the declaration alone", async () => {
  await withTempDir(async (root) => {
    const out = join(root, "out");
    assert.equal(await attachAiExportDeclaration(out, true), null);
    assert.deepEqual(await readdir(root), [], "no out/ directory is created by the helper");
  });
});

test("re-attaching overwrites the previous declaration deterministically", async () => {
  await withTempDir(async (root) => {
    const out = join(root, "out");
    await mkdir(out, { recursive: true });
    const first = new Date("2026-11-10T01:00:00.000Z");
    const second = new Date("2026-11-10T02:00:00.000Z");
    await attachAiExportDeclaration(out, true, first);
    await attachAiExportDeclaration(out, true, second);
    const text = await readFile(join(out, EU_EXPORT_DECLARATION_FILENAME), "utf8");
    assert.ok(text.includes(second.toISOString()));
    assert.ok(!text.includes(first.toISOString()));
  });
});

test("the declaration always carries a generation timestamp", async () => {
  await withTempDir(async (root) => {
    const out = join(root, "out");
    await mkdir(out, { recursive: true });
    await attachAiExportDeclaration(out, true);
    const text = await readFile(join(out, EU_EXPORT_DECLARATION_FILENAME), "utf8");
    assert.match(text, /Generated at \(UTC\) \/ 生成时间（UTC）: \d{4}-\d{2}-\d{2}T/);
  });
});
