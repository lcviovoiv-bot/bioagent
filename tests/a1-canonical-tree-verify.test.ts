import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// 纯离线契约测试：不连 GCP、不碰 /opt、不启 systemd。
// 伪造三棵树 + 一个 env 文件，只验证 scripts/a1-canonical-tree-verify.sh 的
// 退出码与 reason code。平台差异只在“找 bash”这一步，找不到就跳过。

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "..", "scripts", "a1-canonical-tree-verify.sh");

// Git Bash 接受 C:/ 形式；测试里的路径统一转成正斜杠。
const posix = (value: string) => value.replace(/\\/g, "/");

function findBash(): { command: string; reason?: string } {
  const candidates: string[] = [];
  if (process.env.BASH) candidates.push(process.env.BASH);
  if (process.platform === "win32") {
    for (const candidate of [
      "C:/Program Files/Git/bin/bash.exe",
      "C:/Program Files/Git/usr/bin/bash.exe",
      "C:/Program Files (x86)/Git/bin/bash.exe",
    ]) {
      if (existsSync(candidate)) candidates.push(candidate);
    }
  }
  candidates.push("bash");
  for (const command of candidates) {
    const probe = spawnSync(command, ["-c", "test -n \"$BASH_VERSION\""], { encoding: "utf8" });
    if (!probe.error && probe.status === 0) return { command };
  }
  return { command: "", reason: `bash 不可用（试过: ${candidates.join(", ")}）` };
}

const bash = findBash();
const skip = bash.reason ? `skipped: ${bash.reason}` : false;
if (bash.reason) console.log(`[a1-canonical-tree-verify] ${bash.reason} — 用例跳过`);

const KERNEL_WITH_TWO = [
  "def shared_data_lake_root(env=None):",
  "    return None",
  "",
  "def link_shared_data_lake(data_lake, shared_root):",
  "    return {'root': None, 'linked': 0}",
  "",
].join("\n");

const KERNEL_WITH_ONE = ["def shared_data_lake_root(env=None):", "    return None", ""].join("\n");

const ENV_FULL = [
  "BIOMNI_A1_KERNEL_SHARED_DATA_LAKE=/opt/biomni/data-lake",
  "BIOMNI_SOURCE_ROOT=/opt/biomni/app/upstream/biomni",
  "BIOMNI_SANDBOX_RSCRIPT=/opt/r-4.4.3/bin/Rscript",
  "",
].join("\n");

type Fixture = {
  root: string;
  repo: string;
  canonical: string;
  running: string;
  lake: string;
  envFile: string;
};

function makeFixture(options: { canonicalKernel?: string; envText?: string } = {}): Fixture {
  const root = mkdtempSync(join(tmpdir(), "a1-canonical-tree-"));
  const repo = join(root, "repo");
  const canonical = join(root, "canonical");
  const running = join(root, "running", "app");
  const lake = join(root, "lake");
  for (const dir of [join(repo, "services", "biomni-worker"), join(canonical, "services", "biomni-worker"), running, lake]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(join(repo, "services", "biomni-worker", "a1_kernel_server.py"), KERNEL_WITH_TWO);
  writeFileSync(
    join(canonical, "services", "biomni-worker", "a1_kernel_server.py"),
    options.canonicalKernel ?? KERNEL_WITH_TWO,
  );
  // 运行树是扁平的 app/ 布局，故意与规范树不同，验证 resolve_kernel 的两种布局。
  writeFileSync(join(running, "a1_kernel_server.py"), KERNEL_WITH_TWO);
  const envFile = join(root, "a1-kernel.env");
  writeFileSync(envFile, options.envText ?? ENV_FULL);
  return { root, repo, canonical, running, lake, envFile };
}

function runVerify(fixture: Fixture) {
  const result = spawnSync(
    bash.command,
    [
      script,
      "--repo", posix(fixture.repo),
      "--canonical", posix(fixture.canonical),
      "--running", posix(fixture.running),
      "--lake", posix(fixture.lake),
      "--env-file", posix(fixture.envFile),
      "--json",
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.error, undefined, `spawn 失败: ${result.error?.message ?? ""}`);
  return result;
}

type Report = {
  ok: boolean;
  failed: number;
  gates: { gate: string; status: string; reason: string; detail: string }[];
  missing_functions: string[];
};

function parseReport(stdout: string): Report {
  const parsed = JSON.parse(stdout) as Report;
  assert.ok(Array.isArray(parsed.gates) && parsed.gates.length === 4, "四道闸必须都有结论");
  return parsed;
}

const gateReason = (report: Report, gate: string) => report.gates.find((g) => g.gate === gate)?.reason;

test("四道闸全绿：退出码 0，owner 闸在未给 --run-as 时明确 skipped", { skip }, () => {
  const fixture = makeFixture();
  try {
    const result = runVerify(fixture);
    assert.equal(result.status, 0, `stdout=${result.stdout}\nstderr=${result.stderr}`);
    const report = parseReport(result.stdout);
    assert.equal(report.ok, true);
    assert.equal(report.failed, 0);
    for (const gate of report.gates) {
      assert.equal(gate.status, "ok", `${gate.gate} 应为 ok`);
    }
    assert.equal(gateReason(report, "tree"), "none");
    assert.equal(gateReason(report, "functions"), "none");
    assert.equal(gateReason(report, "env"), "none");
    assert.equal(gateReason(report, "owner"), "skipped");
    assert.deepEqual(report.missing_functions, []);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("sha 漂移：tree 闸 fail/tree_drift，函数与 env 闸仍各自出结论", { skip }, () => {
  // 只改注释：函数集合不变，证明 tree 与 functions 是两道互相独立的闸。
  const fixture = makeFixture({ canonicalKernel: `${KERNEL_WITH_TWO}# stale copy from 82b1daba\n` });
  try {
    const result = runVerify(fixture);
    assert.equal(result.status, 1);
    const report = parseReport(result.stdout);
    assert.equal(report.ok, false);
    assert.equal(gateReason(report, "tree"), "tree_drift");
    assert.match(report.gates.find((g) => g.gate === "tree")?.detail ?? "", /canonical_sha!=repo_sha/);
    assert.equal(gateReason(report, "functions"), "none");
    assert.equal(gateReason(report, "env"), "none");
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("缺函数：functions 闸 fail/missing_functions 并点名 link_shared_data_lake", { skip }, () => {
  const fixture = makeFixture({ canonicalKernel: KERNEL_WITH_ONE });
  try {
    const result = runVerify(fixture);
    assert.equal(result.status, 1);
    const report = parseReport(result.stdout);
    assert.equal(gateReason(report, "functions"), "missing_functions");
    assert.deepEqual(report.missing_functions, ["link_shared_data_lake"]);
    // 差集不是唯一失败原因：sha 也必然不同，两道闸都要如实报。
    assert.equal(gateReason(report, "tree"), "tree_drift");
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("env 缺键：env 闸 fail/env_missing，stderr 指名文件与键", { skip }, () => {
  const fixture = makeFixture({
    envText: [
      "BIOMNI_A1_KERNEL_SHARED_DATA_LAKE=/opt/biomni/data-lake",
      "BIOMNI_SOURCE_ROOT=/opt/biomni/app/upstream/biomni",
      "",
    ].join("\n"),
  });
  try {
    const result = runVerify(fixture);
    assert.equal(result.status, 1);
    const report = parseReport(result.stdout);
    assert.equal(gateReason(report, "env"), "env_missing");
    assert.equal(gateReason(report, "tree"), "none");
    assert.equal(gateReason(report, "functions"), "none");
    assert.match(result.stderr, /BIOMNI_SANDBOX_RSCRIPT/);
    assert.ok(result.stderr.includes(posix(fixture.envFile)), `stderr 应包含文件路径: ${result.stderr}`);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("注释掉的键不算生效：drop-in 的 Environment= 前缀能识别", { skip }, () => {
  const fixture = makeFixture({
    envText: [
      "BIOMNI_A1_KERNEL_SHARED_DATA_LAKE=/opt/biomni/data-lake",
      "#BIOMNI_SOURCE_ROOT=/opt/biomni/app/upstream/biomni",
      "Environment=\"BIOMNI_SANDBOX_RSCRIPT=/opt/r-4.4.3/bin/Rscript\"",
      "",
    ].join("\n"),
  });
  try {
    const result = runVerify(fixture);
    assert.equal(result.status, 1);
    const report = parseReport(result.stdout);
    assert.equal(gateReason(report, "env"), "env_missing");
    assert.match(result.stderr, /BIOMNI_SOURCE_ROOT/);
    assert.doesNotMatch(result.stderr, /缺键: .*BIOMNI_SANDBOX_RSCRIPT/);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});
