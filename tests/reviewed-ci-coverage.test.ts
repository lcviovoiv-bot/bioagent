import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coverageReport, parseWorkflow, extractTestFiles } from "../scripts/check-reviewed-ci-coverage.mjs";

const workflows = [".github/workflows/fixture.yml"];
const tests = [
  { file: "tests/a.test.ts", packages: ["fixture"], status: "merged" },
  { file: "tests/b.test.tsx", packages: ["fixture"], status: "pending" },
];
const header = `name: fixture\non:\n  workflow_dispatch:\n  pull_request:\n  push:\n    branches: [main]\njobs:\n  test:\n    runs-on: [self-hosted, Windows, X64]\n    steps:\n`;

function fixture(body: string, includeA = true, includeB = false) {
  const cwd = mkdtempSync(join(tmpdir(), "reviewed-ci-coverage-"));
  mkdirSync(join(cwd, ".github/workflows"), { recursive: true });
  mkdirSync(join(cwd, "tests"), { recursive: true });
  if (includeA) writeFileSync(join(cwd, "tests/a.test.ts"), "// fixture\n");
  if (includeB) writeFileSync(join(cwd, "tests/b.test.tsx"), "// fixture\n");
  writeFileSync(join(cwd, workflows[0]), header + body);
  return cwd;
}

test("显式 pending 可报告但不会宣称 G0；严格模式要求 pending 清零", () => {
  const cwd = fixture("    - run: node --test tests/a.test.ts\n");
  try {
    const report = coverageReport({ cwd, workflows, reviewedTests: tests });
    assert.deepEqual(report.pending.map((x) => x.file), ["tests/b.test.tsx"]);
    assert.equal(report.missing.length, 0);
    assert.equal(report.g0, false);
    const strict = coverageReport({ cwd, workflows, reviewedTests: tests, strict: true });
    assert.equal(strict.missing.some((x) => x.reason.includes("strict G0 requires zero pending")), true);
    assert.equal(strict.g0, false);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("所有依赖存在并由启用的命令执行时严格 G0 通过", () => {
  const cwd = fixture("    - run: node --test tests/a.test.ts tests/b.test.tsx\n", true, true);
  try {
    const report = coverageReport({ cwd, workflows, reviewedTests: tests, strict: true });
    assert.deepEqual(report.pending, []);
    assert.deepEqual(report.missing, []);
    assert.deepEqual(report.stale, []);
    assert.equal(report.g0, true);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("注释中的测试路径不构成覆盖", () => {
  const cwd = fixture("    # run: node --test tests/a.test.ts\n    - run: echo ready\n");
  try {
    const report = coverageReport({ cwd, workflows, reviewedTests: tests.slice(0, 1) });
    assert.equal(report.missing.some((x) => x.file === "tests/a.test.ts"), true);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("if:false 禁用步骤中的测试路径不构成覆盖", () => {
  const cwd = fixture("    - if: false\n      run: node --test tests/a.test.ts\n");
  try {
    const report = coverageReport({ cwd, workflows, reviewedTests: tests.slice(0, 1) });
    assert.equal(report.missing.some((x) => x.file === "tests/a.test.ts"), true);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("缺少 X64 runner 标签时结构校验失败", () => {
  const cwd = fixture("    - run: node --test tests/a.test.ts\n");
  try {
    const path = join(cwd, workflows[0]);
    writeFileSync(path, (header + "    - run: node --test tests/a.test.ts\n").replace("self-hosted, Windows, X64", "self-hosted, Windows"));
    const report = coverageReport({ cwd, workflows, reviewedTests: tests.slice(0, 1) });
    assert.equal(report.missing.some((x) => x.reason.includes("X64")), true);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("self-hosted Linux 回退标签满足 runner 契约", () => {
  const cwd = fixture("    - run: node --test tests/a.test.ts\n");
  try {
    const path = join(cwd, workflows[0]);
    writeFileSync(path, (header + "    - run: node --test tests/a.test.ts\n").replace("self-hosted, Windows, X64", "self-hosted, Linux, X64, gcp-build"));
    const report = coverageReport({ cwd, workflows, reviewedTests: tests.slice(0, 1) });
    assert.equal(report.missing.some((x) => x.reason.includes("runs-on")), false);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("GitHub-hosted runner 标签不满足 runner 契约", () => {
  const cwd = fixture("    - run: node --test tests/a.test.ts\n");
  try {
    const path = join(cwd, workflows[0]);
    writeFileSync(path, (header + "    - run: node --test tests/a.test.ts\n").replace("self-hosted, Windows, X64", "ubuntu-latest"));
    const report = coverageReport({ cwd, workflows, reviewedTests: tests.slice(0, 1) });
    assert.equal(report.missing.some((x) => x.reason.includes("self-hosted")), true);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("nightly workflow accepts schedule plus dispatch and rejects pull_request", () => {
  const nightly = `name: agent-guards\non:\n  workflow_dispatch:\n  schedule:\n    - cron: '17 19 * * *'\njobs:\n  test:\n    runs-on: [self-hosted, Linux, X64, gcp-build]\n    steps:\n      - run: node --test tests/a.test.ts\n`;
  const ok = parseWorkflow(nightly, { cadence: "nightly" });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.executed.has("tests/a.test.ts"), true);
  const stillOnPr = parseWorkflow(header + "    - run: node --test tests/a.test.ts\n", { cadence: "nightly" });
  assert.equal(stillOnPr.errors.some((error) => error.includes("must not run on pull_request")), true);
  const missingSchedule = parseWorkflow(
    `name: agent-guards\non:\n  workflow_dispatch:\njobs:\n  test:\n    runs-on: [self-hosted, Linux, X64]\n    steps:\n      - run: node --test tests/a.test.ts\n`,
    { cadence: "nightly" },
  );
  assert.equal(missingSchedule.errors.some((error) => error.includes("schedule trigger required")), true);
});

test("解析器只抽取可执行 run 命令并识别 TSX 与 unittest discover", () => {
  const parsed = parseWorkflow(header + "    - run: node --test tests/a.test.tsx\n    - run: python -m unittest discover -s tests -p test_fixture.py\n    - if: false\n      run: node --test tests/disabled.test.ts\n");
  assert.deepEqual([...parsed.executed].sort(), ["tests/a.test.tsx", "tests/test_fixture.py"]);
  const commented = parseWorkflow(header + "    # - run: node --test tests/a.test.ts\n    - run: echo ready\n");
  assert.deepEqual([...commented.executed], []);
  assert.equal(extractTestFiles("node --test tests/a.test.ts").has("tests/a.test.ts"), true);
});

test("run内部注释、echo路径和表达式禁用步骤不构成执行覆盖", () => {
  const parsed = parseWorkflow(header + '    - run: |\n        # node --test tests/commented.test.ts\n        echo "tests/echoed.test.ts"\n    - if: ${{ false }}\n      run: node --test tests/disabled.test.ts\n');
  assert.deepEqual([...parsed.executed], []);
});

test("nightly-only 的登记测试不算 PR 级证据，报告要分开计数", () => {
  const cwd = fixture("    - run: node --test tests/b.test.tsx\n", true, true);
  const nightly = [
    "name: agent-guards",
    "on:",
    "  workflow_dispatch:",
    "  schedule:",
    "    - cron: '17 19 * * *'",
    "jobs:",
    "  test:",
    "    runs-on: [self-hosted, Linux, X64, gcp-build]",
    "    steps:",
    "      - run: node --test tests/a.test.ts",
    "",
  ].join("\n");
  writeFileSync(join(cwd, ".github/workflows/agent-guards.yml"), nightly);
  try {
    const report = coverageReport({
      cwd,
      workflows: [...workflows, ".github/workflows/agent-guards.yml"],
      reviewedTests: tests,
      strict: true,
    });
    // a 只在 nightly 里跑：仍算 covered（门禁语义不变），但不算 PR 已验证。
    assert.deepEqual(report.missing, []);
    assert.equal(report.g0, true);
    assert.deepEqual(report.nightlyOnlyTests, ["tests/a.test.ts"]);
    assert.equal(report.prVerifiedCount, 1);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
