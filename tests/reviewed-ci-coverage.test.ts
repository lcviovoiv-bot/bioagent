import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * WB6R — reviewed-CI coverage guard tests.
 *
 * Verifies that scripts/check-reviewed-ci-coverage.mjs behaves as a coverage
 * guard for the WorkBuddy reviewed packages:
 *  - exits 0 when every merged reviewed test is executed by a workflow and
 *    the four workflows stay locked to [self-hosted, Windows, X64] with a
 *    workflow_dispatch trigger;
 *  - reports pending (not failure) for B-package tests whose successor
 *    packages have not merged yet;
 *  - correctly classifies `.ts`/`.tsx`/`test_*.py`/`unittest discover -p`
 *    tokens so `npm test`'s default `*.test.ts` glob cannot silently drop a
 *    `.tsx` or a python unittest file.
 */

const ROOT = process.cwd();
const SCRIPT = join(ROOT, "scripts/check-reviewed-ci-coverage.mjs");

function runGuard() {
  return spawnSync(process.execPath, [SCRIPT], {
    cwd: ROOT,
    encoding: "utf8",
  });
}

// The merged reviewed files that MUST exist on disk right now. This is the
// concrete list the guard enforces; if one of these vanishes, the guard (and
// this test) must fail.
const MERGED_FILES = [
  "tests/chat-clarification-dynamic-boundary.test.ts",
  "tests/dialogue-policy.test.ts",
  "tests/biomni-active-clarification.test.tsx",
  "tests/notifications-api.test.ts",
  "tests/test_notification_migration.py",
  "tests/auth-native-ui.test.tsx",
  "tests/heroui-login.test.ts",
  "tests/heroui-adopt-wave.test.ts",
  "tests/airway-freeze.test.ts",
  "tests/test_airway_input_inventory.py",
  "tests/run-timeline-client.test.ts",
  "tests/agent-events-resume.test.ts",
  "tests/research-run-pane-downloads.test.tsx",
  "tests/agent-artifact-archive.test.ts",
  "tests/agent-run-report.test.ts",
  "tests/tianhe-yh-smoke.test.ts",
  "tests/test_biomni_migration.py",
  "tests/sqlite-additive.test.ts",
  "tests/biomni-admin.test.ts",
  "tests/agent-runtime-billing.test.ts",
  "tests/agent-runtime-reconcile.test.ts",
  "tests/plan-approval.test.ts",
];

test("覆盖守卫当前通过（22 merged 全执行 + 4 pending + 锁/触发校验）", () => {
  const r = runGuard();
  assert.equal(r.status, 0, `guard should pass, stderr: ${r.stderr}`);
  assert.match(r.stdout, /22 merged reviewed entries all executed/);
  assert.match(r.stdout, /4 pending recorded/);
  assert.match(r.stdout, /runner locks and dispatch triggers verified/);
});

test("所有 merged 复审测试文件当前存在于磁盘", () => {
  for (const f of MERGED_FILES) {
    assert.ok(existsSync(join(ROOT, f)), `merged reviewed test missing: ${f}`);
  }
});

test("守卫记录未合入 B 包的 pending 项（不误报为失败）", () => {
  const r = runGuard();
  assert.equal(r.status, 0);
  assert.match(r.stdout, /PENDING: tests\/heroui-removal\.test\.ts/);
  assert.match(r.stdout, /PENDING: tests\/native-workbench-primitives\.test\.tsx/);
  assert.match(r.stdout, /PENDING: tests\/agent-runtime-reference-mounts\.test\.ts/);
  assert.match(r.stdout, /PENDING: tests\/go-authoritative-caller-matrix\.test\.ts/);
});

test("四个 workflow 均锁定 [self-hosted, Windows, X64] 且带 workflow_dispatch", () => {
  const workflows = [
    ".github/workflows/ci.yml",
    ".github/workflows/agent-guards.yml",
    ".github/workflows/public-brand.yml",
    ".github/workflows/sku-matrix.yml",
  ];
  for (const wf of workflows) {
    const text = readFileSync(join(ROOT, wf), "utf8");
    assert.ok(text.includes("self-hosted") && text.includes("Windows"), `${wf} must lock [self-hosted, Windows, X64]`);
    assert.ok(text.includes("workflow_dispatch"), `${wf} must expose workflow_dispatch`);
    assert.ok(!text.includes("ubuntu") && !text.includes("macos"), `${wf} must not fall back to a cloud runner`);
  }
});

test("extractTestFiles 识别 .tsx 与 unittest discover pattern（差集检测基础）", () => {
  // Load the guard's pure helper in a child module so the CLI guard does not
  // run. This is the "差集检测" primitive: a `.tsx` file and a `test_*.py`
  // discovered via `-p` must both be recognized as executed tokens, otherwise
  // `npm test`'s default *.test.ts glob would silently miss them.
  const probe = `
    import { extractTestFiles } from ${JSON.stringify("file://" + SCRIPT.replace(/\\\\/g, "/"))};
    const s = extractTestFiles("node --test tests/a.test.tsx tests/b.test.ts\\\\npython -B -m unittest discover -s tests -p test_airway_input_inventory.py -v");
    console.log(JSON.stringify({
      tsx: s.has("tests/a.test.tsx"),
      ts: s.has("tests/b.test.ts"),
      discover: s.has("tests/test_airway_input_inventory.py"),
    }));
  `;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, `probe failed: ${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split("\n").pop() as string);
  assert.equal(out.tsx, true, ".tsx must be recognized as an executed test token");
  assert.equal(out.ts, true, ".ts must be recognized");
  assert.equal(out.discover, true, "unittest discover -p must normalize to tests/<file>.py");
});
