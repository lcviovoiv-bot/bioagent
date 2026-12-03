/**
 * 101 个技能包的形态校验。
 *
 * 这条测试是「形态升级」的验收：每个包都必须能归一成
 * `{id, entrypoint, status, files, owner, org_visibility, _meta}`，且
 * - `id` 合法且等于文件名；
 * - `entrypoint` 命中 `files` 里的某个键；
 * - `status` ∈ private / pending_publication / published；
 * - 每个文件 `chars === text.length`（归一后），路径通过安全归一；
 * - `_meta.bytes` 等于文件正文的 UTF-8 字节和（不许出现「元数据说 8KB、实际 3KB」）。
 *
 * 同时守住两条不许退化的东西：
 * - 目录条数 101（`src/lib/biomni/skills-index.ts` 也是 101，两边必须同集合）；
 * - 旧形态（只有 `_meta` + `files`，没有信封）仍然能解析 —— kernel 侧可能有
 *   老包在跑，不能一朝升级就把它们全部判死。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  KNOW_HOW_STATUSES,
  inferEntrypoint,
  parseKnowHowDocument,
  serializeKnowHowDocument,
  summarize,
} from "../../src/lib/skills/know-how";
import { officialRoot } from "../../src/lib/skills/know-how-store";

const ROOT = officialRoot();
const IDS = readdirSync(ROOT)
  .filter((name) => name.endsWith(".json"))
  .map((name) => name.slice(0, -5))
  .sort();

function readPackage(id: string): unknown {
  return JSON.parse(readFileSync(join(ROOT, `${id}.json`), "utf-8"));
}

describe("know-how: 101 个技能包形态", () => {
  it("目录里恰好 101 个包", () => {
    assert.equal(IDS.length, 101, `实际 ${IDS.length} 个：${IDS.join(", ")}`);
  });

  it("每个包都能归一成新形态，且 id/entrypoint/status/files 全部有效", () => {
    const failures: string[] = [];
    for (const id of IDS) {
      const parsed = parseKnowHowDocument(readPackage(id), { id });
      if (!parsed.ok) {
        failures.push(`${id}: ${parsed.reason} — ${parsed.message}`);
        continue;
      }
      const doc = parsed.document;
      if (doc.id !== id) failures.push(`${id}: id=${doc.id}`);
      if (!KNOW_HOW_STATUSES.includes(doc.status)) failures.push(`${id}: status=${doc.status}`);
      if (!doc.files[doc.entrypoint]) failures.push(`${id}: entrypoint=${doc.entrypoint} 不在 files`);
      const empty = Object.entries(doc.files).filter(([, file]) => file.text.length === 0);
      if (empty.length) failures.push(`${id}: 空文件 ${empty.map(([p]) => p).join(",")}`);
    }
    assert.deepEqual(failures, []);
  });

  it("chars 与 _meta.bytes 和正文一致（归一后重算）", () => {
    const failures: string[] = [];
    for (const id of IDS) {
      const parsed = parseKnowHowDocument(readPackage(id), { id });
      assert.ok(parsed.ok, `${id} 无法解析`);
      const doc = parsed.document;
      const bytes = Object.values(doc.files).reduce(
        (sum, file) => sum + new TextEncoder().encode(file.text).length,
        0,
      );
      for (const [path, file] of Object.entries(doc.files)) {
        if (file.chars !== file.text.length) failures.push(`${id}/${path}: chars=${file.chars} len=${file.text.length}`);
      }
      if (doc._meta.bytes !== bytes) failures.push(`${id}: _meta.bytes=${doc._meta.bytes} 实际=${bytes}`);
      if (doc._meta.files !== Object.keys(doc.files).length) {
        failures.push(`${id}: _meta.files=${doc._meta.files} 实际=${Object.keys(doc.files).length}`);
      }
    }
    assert.deepEqual(failures, []);
  });

  it("落盘形态已升级：id / entrypoint / status 三个字段都在磁盘上", () => {
    const missing: string[] = [];
    for (const id of IDS) {
      const raw = readPackage(id) as Record<string, unknown>;
      for (const key of ["id", "entrypoint", "status", "files"]) {
        if (raw[key] === undefined) missing.push(`${id}:${key}`);
      }
      if (raw.id !== id) missing.push(`${id}:id 与文件名不一致`);
      if (raw.status !== "published") missing.push(`${id}:status=${String(raw.status)}（官方目录应为 published）`);
    }
    assert.deepEqual(missing, []);
  });

  it("官方目录里的 101 个 id 与 skills-index 的 101 条同集合", () => {
    const index = readFileSync(join(process.cwd(), "src/lib/biomni/skills-index.ts"), "utf-8");
    const catalog = [...index.matchAll(/^ {4}id: "([^"]+)",$/gm)].map((m) => m[1]).sort();
    assert.equal(catalog.length, 101, `目录解析到 ${catalog.length} 条`);
    assert.deepEqual(IDS, catalog);
  });

  it("旧形态（无信封）仍可解析：entrypoint 自动推断、状态默认 published", () => {
    const legacy = {
      _meta: { skill: "legacy-demo", bytes: 0, files: 2, skipped: [] },
      files: {
        "references/note.md": { chars: 3, text: "abc" },
        "scripts/basic_workflow.R": { chars: 5, text: "1+1\n" },
      },
    };
    const parsed = parseKnowHowDocument(legacy, { id: "legacy-demo" });
    assert.ok(parsed.ok);
    assert.equal(parsed.document.status, "published");
    assert.equal(parsed.document.entrypoint, "scripts/basic_workflow.R");
    assert.ok(parsed.warnings.includes("entrypoint_inferred:scripts/basic_workflow.R"));
  });

  it("推断入口的优先级：SKILL.md > run_* > 00_ 流水线头 > 字典序", () => {
    const files = (paths: string[]) =>
      Object.fromEntries(paths.map((path) => [path, { chars: 1, text: "x" }]));
    assert.equal(inferEntrypoint(files(["SKILL.md", "scripts/main.R"])), "SKILL.md");
    assert.equal(inferEntrypoint(files(["scripts/run_all.py", "scripts/zzz.py"])), "scripts/run_all.py");
    assert.equal(
      inferEntrypoint(files(["scripts/01_ingest_qc.R", "scripts/00_route.R"])),
      "scripts/00_route.R",
    );
    assert.equal(inferEntrypoint(files(["scripts/b.R", "scripts/a.R"])), "scripts/a.R");
    assert.equal(inferEntrypoint(files(["references/only.md"])), "references/only.md");
  });

  it("非法包被拒绝而不是静默降级", () => {
    assert.equal(parseKnowHowDocument(null).ok, false);
    assert.equal(parseKnowHowDocument({ files: {} }).ok, false);
    assert.equal(parseKnowHowDocument({ id: "x", files: { "a.txt": { text: "x" } }, status: "bogus" }).ok, false);
    assert.equal(
      parseKnowHowDocument({ id: "x", files: { "a.txt": { text: "x" } }, entrypoint: "missing.R" }).ok,
      false,
    );
    const traversal = parseKnowHowDocument({
      id: "x",
      files: { "../etc/passwd": { text: "x" }, "scripts/a.R": { text: "y" } },
    });
    assert.ok(traversal.ok);
    assert.deepEqual(Object.keys(traversal.document.files), ["scripts/a.R"]);
    assert.ok(traversal.warnings.includes("path_rejected:../etc/passwd"));
  });

  it("serialize 是归一后的稳定形态（再解析一次不变）", () => {
    for (const id of IDS.slice(0, 12)) {
      const parsed = parseKnowHowDocument(readPackage(id), { id });
      assert.ok(parsed.ok);
      const once = serializeKnowHowDocument(parsed.document);
      const twice = parseKnowHowDocument(once, { id });
      assert.ok(twice.ok);
      assert.deepEqual(
        serializeKnowHowDocument(twice.document),
        once,
        `${id} 二次序列化漂移`,
      );
      assert.equal(summarize(twice.document).id, id);
    }
  });

  it("包文件体积与 _meta.bytes 同量级（防止误把 base64 塞进来）", () => {
    for (const id of IDS) {
      const parsed = parseKnowHowDocument(readPackage(id), { id });
      assert.ok(parsed.ok);
      const onDisk = statSync(join(ROOT, `${id}.json`)).size;
      const bytes = parsed.document._meta.bytes;
      // JSON 会有转义开销；正文超过磁盘体积说明 _meta 被算错了。
      assert.ok(bytes <= onDisk, `${id}: bytes=${bytes} > 文件 ${onDisk}`);
    }
  });
});
