import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * ui.control evidence guard.
 *
 * The manifest used to flip a control row to `partial` when its label appeared
 * anywhere in src. That is how 892 of 998 controls were scored "present" while
 * almost none had been seen rendering. This test makes the old shortcut
 * impossible: a `partial` row must be reproducible from a runtime capture —
 * the row id carries sha1(tag|name|state), and that exact triple has to exist in
 * a committed evidence file. A label in src, an i18n entry or a template string
 * cannot satisfy it.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const MANIFEST = join(ROOT, "docs", "biomni-parity", "MANIFEST-20261110.json");
const EVIDENCE_DIR = join(ROOT, "docs", "biomni-parity", "evidence", "runtime-controls");

const sha = (value: string) => createHash("sha1").update(value).digest("hex").slice(0, 6);
const CONTROL_STATUSES = ["partial", "missing", "unverified"];

type Control = { tag: string; name: string; state: string };
type EvidencePage = { url?: string; error?: string; controls?: Control[] };
type EvidenceDoc = { schema?: string; env?: { platform?: string; userAgent?: string }; pages?: Record<string, EvidencePage> };
type Row = { id: string; domain: string; status: string; bioagentFile: string; notes: string };

const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { rows: Row[] };
const controlRows = manifest.rows.filter((row) => row.domain === "ui.control");

const evidenceFiles = existsSync(EVIDENCE_DIR)
  ? readdirSync(EVIDENCE_DIR).filter((name) => name.endsWith(".json")).map((name) => join(EVIDENCE_DIR, name))
  : [];

/** Every control triple that a committed runtime capture actually observed. */
const observed = new Set<string>();
for (const file of evidenceFiles) {
  const doc = JSON.parse(readFileSync(file, "utf8")) as EvidenceDoc;
  assert.equal(doc.schema, "bioagent.parity-runtime-controls/v1", `${relative(ROOT, file)} 不是运行时证据`);
  assert.ok(
    doc.env && doc.env.platform && doc.env.userAgent,
    `${relative(ROOT, file)} 没有记录 platform/userAgent，环境不可比`,
  );
  for (const page of Object.values(doc.pages || {})) {
    if (page.error) continue; // 重定向/加载失败：没有记录控件，也就不构成证据
    for (const control of page.controls || []) {
      observed.add(sha(`${control.tag}|${control.name}|${control.state}`));
    }
  }
}

describe("ui.control rows are evidenced by a runtime capture", () => {
  it("uses only runtime-backed statuses", () => {
    assert.ok(controlRows.length > 0, "清单里没有 ui.control 行");
    for (const row of controlRows) {
      assert.ok(CONTROL_STATUSES.includes(row.status), `${row.id} 的状态 ${row.status} 不是运行时口径`);
    }
  });

  it("points every partial row at a committed evidence file", () => {
    const partial = controlRows.filter((row) => row.status === "partial");
    for (const row of partial) {
      assert.ok(
        row.bioagentFile.startsWith("docs/biomni-parity/evidence/runtime-controls/"),
        `${row.id} 的 partial 不是由运行时证据支撑：${row.bioagentFile || "(空)"}`,
      );
      assert.ok(existsSync(join(ROOT, row.bioagentFile)), `${row.id} 指向的证据文件不存在`);
    }
  });

  it("reproduces every partial row from the evidence bytes", () => {
    for (const row of controlRows) {
      if (row.status !== "partial") continue;
      const fingerprint = row.id.slice(row.id.lastIndexOf("-") + 1);
      assert.ok(
        observed.has(fingerprint),
        `${row.id} 在运行时证据里找不到 tag|name|state，id 与证据不一致`,
      );
    }
  });

  it("never claims a control is missing without having captured its page", () => {
    for (const row of controlRows) {
      if (row.status !== "missing") continue;
      assert.match(row.notes, /runtime capture of/, `${row.id} 判 missing 但没有运行时采集中文说明`);
    }
  });
});
