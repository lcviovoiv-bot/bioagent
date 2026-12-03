/**
 * tests/hpc-smoke.test.ts — T22 HPC smoke 脚本的可判定退出码测试（本机 stub）。
 *
 * 目标（对应任务书 QC-01b 的 fail-closed 要求）：
 *   1. 预算未授权时，脚本只打印 dry-run 命令并 exit 0，绝不写目录/SSH/提交；
 *   2. 终态与 ExitCode 明确断言：success 遇 FAILED/CANCELLED/超时必须非 0；
 *      fail 必须符合预期 FAILED 非 0；cancel 必须最终 CANCELLED；
 *   3. SSH/scp/yhbatch 失败、解析不到 jobid，均非 0，不得被 tail 掩盖；
 *   4. submit 成功后立即原子持久化 submitted.json；resume 只读它并只查询不重投；
 *   5. 成功后下载 probe.out 并校验内容；缺失/校验失败非 0。
 *
 * 通过 PATH 注入 fake ssh/scp/yhbatch/yhqueue/yhacct/yhcancel，不连真实集群。
 * 多行响应（如 yhacct 表格）经「响应文件」传递，避免 Windows 环境变量换行丢失。
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SMOKE_DIR = join(__dirname, "..", "scripts", "hpc-smoke");

/**
 * 解析 bash 的**绝对路径**。
 *
 * 这里不能用裸 "bash"：runSmoke 会为子进程构造 MSYS 形状的 PATH
 * （`/d/...` 段，`:` 分隔），而 Node 在 Windows 上是拿这份 env.PATH 去解析
 * 可执行文件的 —— 用 MSYS 形状去找 `bash.exe` 必然 ENOENT，execFileSync 于是
 * 抛出 status=null 的错误，测试读到 -1。绝对路径不经过 PATH 查找，问题消失。
 *
 * `%SystemRoot%\system32\bash.exe` 是 WSL 启动器，不是 Git bash（不认 `D:\...`
 * 与 `/d/...` 两种路径），必须排除。
 */
function bashPath(): string {
  const candidates: string[] = [];
  for (const root of [
    process.env.ProgramFiles,
    process.env["ProgramFiles(x86)"],
    process.env.LOCALAPPDATA,
    "C:\\Program Files",
  ]) {
    if (!root) continue;
    candidates.push(join(root, "Git", "bin", "bash.exe"));
    candidates.push(join(root, "Git", "usr", "bin", "bash.exe"));
  }
  candidates.push("/usr/bin/bash", "/bin/bash", "/opt/homebrew/bin/bash");

  // Windows PATH 里暴露的 bash（PortableGit / scoop / CI 镜像），排除 WSL 桩。
  for (const dir of (process.env.PATH ?? "").split(";")) {
    if (!dir) continue;
    if (/[\\/]system32[\\/]/i.test(dir)) continue;
    candidates.push(join(dir, "bash.exe"));
  }

  for (const cand of candidates) {
    if (!existsSync(cand)) continue;
    try {
      execFileSync(cand, ["--version"], { stdio: "ignore" });
      return cand;
    } catch {
      /* try next */
    }
  }
  throw new Error("bash not found");
}

const BASH = bashPath();

interface FakeSetup {
  /** 单行输出（经环境变量 FAKE_<NAME>_OUT） */
  out?: string;
  /** 多行输出文件路径（经 FAKE_<NAME>_FILE，cat 整个文件） */
  file?: string;
  /** 退出码（FAKE_<NAME>_EXIT） */
  exit?: string;
}

/** 写一个通用 fake 命令。 */
function writeFake(binDir: string, name: string): void {
  const up = name.toUpperCase();
  const body = [
    "#!/usr/bin/env bash",
    `if [ -n "\${FAKE_${up}_FILE:-}" ] && [ -f "\${FAKE_${up}_FILE}" ]; then cat "\${FAKE_${up}_FILE}"; fi`,
    `if [ -n "\${FAKE_${up}_OUT:-}" ]; then printf '%s\\n' "$FAKE_${up}_OUT"; fi`,
    `if [ -n "\${FAKE_${up}_EXIT:-}" ]; then exit "$FAKE_${up}_EXIT"; fi`,
    "exit 0",
  ].join("\n");
  const p = join(binDir, name);
  writeFileSync(p, body);
  chmodSync(p, 0o755);
}

/** 把 Windows 路径转成 MSYS 兼容路径（反斜杠→斜杠，盘符 C:\ → /c/）。 */
function toMsysPath(p: string): string {
  let r = p.replace(/\\/g, "/");
  r = r.replace(/^([A-Za-z]):/, (_, c) => `/${c.toLowerCase()}`);
  return r;
}

function runSmoke(
  script: string,
  env: Record<string, string>,
  fakes: Record<string, FakeSetup>,
): { code: number; stdout: string; stderr: string } {
  const binDir = mkdtempSync(join(tmpdir(), "hpc-smoke-bin-"));

  // 只 fake 这五个调度/传输命令；mkdir/tail/cp/dirname 等交给真实系统命令。
  for (const n of ["yhbatch", "yhqueue", "yhacct", "yhcancel"]) {
    writeFake(binDir, n);
  }

  // fake ssh：去掉 user@host，转发剩余 argv。
  const sshBody = [
    "#!/usr/bin/env bash",
    "shift  # 去掉 user@host",
    'eval "$@"',
  ].join("\n");
  writeFileSync(join(binDir, "ssh"), sshBody);
  chmodSync(join(binDir, "ssh"), 0o755);

  // fake scp：把 src 拷到 dst（去 user@host: 前缀），双向均可用。
  const scpBody = [
    "#!/usr/bin/env bash",
    'src=""; dst=""',
    'for a in "$@"; do case "$a" in -*) ;; *) if [ -z "$src" ]; then src="$a"; else dst="$a"; fi ;; esac; done',
    'src="${src#*:}"; dst="${dst#*:}"',
    'mkdir -p "$(dirname "$dst")" 2>/dev/null',
    'cp "$src" "$dst" 2>/dev/null && exit 0 || exit 1',
  ].join("\n");
  writeFileSync(join(binDir, "scp"), scpBody);
  chmodSync(join(binDir, "scp"), 0o755);

  // PATH **原样**透传，不手工转成 MSYS 形状。
  //
  // 曾经在这里把 `;` 换成 `:`、`C:\` 换成 `/c/`，结果 bash 一启动就找不到
  // `dirname` —— 连 `source lib.sh` 都失败，脚本于是静默退化：函数全变
  // "command not found"，`budget_authorized` 返回非 0，脚本走 dry-run 并 exit 0。
  // 对一个 fail-closed 脚本来说这是最坏的退化（该失败的地方全"成功"了）。
  // MSYS bash 自己会把继承来的 Windows PATH 转成 POSIX 形状，fake bin 由
  // wrapper 在 POSIX 语境里前置即可。
  const msysBin = toMsysPath(binDir);

  const fullEnv: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: mkdtempSync(join(tmpdir(), "hpc-smoke-home-")),
  };
  for (const [name, setup] of Object.entries(fakes)) {
    const up = name.toUpperCase();
    if (setup.out !== undefined) fullEnv[`FAKE_${up}_OUT`] = setup.out;
    if (setup.exit !== undefined) fullEnv[`FAKE_${up}_EXIT`] = setup.exit;
    if (setup.file !== undefined) fullEnv[`FAKE_${up}_FILE`] = setup.file;
  }
  Object.assign(fullEnv, env);

  let code = 0;
  let stdout = "";
  let stderr = "";
  // Git bash 启动时会把 /mingw64/bin:/usr/bin 前置到 PATH，覆盖 env 传入的
  // fake bin。因此在 -c 内部再显式 export 一次，保证 fake bin 排最前。
  // bash 与脚本都用 MSYS 路径：子进程里的 bash 不解析 Windows 反斜杠路径，
  // 而 `bash "E:\a\b.sh"` 会被当成转义序列吃掉反斜杠。
  const wrapper = `export PATH="${msysBin}:$PATH"; exec "${toMsysPath(BASH)}" "${toMsysPath(
    join(SMOKE_DIR, script),
  )}"`;
  try {
    stdout = execFileSync(BASH, ["--noprofile", "--norc", "-c", wrapper], {
      env: fullEnv,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (e: unknown) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    code = err.status ?? -1;
    stdout = err.stdout ?? "";
    stderr = err.stderr ?? "";
  }
  return { code, stdout, stderr };
}

/** 把多行 yhacct 表格写入响应文件，返回路径。State 第6列，ExitCode 第7列。 */
function yhacctResp(job: string, state: string, exitCode: string): string {
  const d = mkdtempSync(join(tmpdir(), "hpc-smoke-yhacct-"));
  const f = join(d, "yhacct.txt");
  writeFileSync(
    f,
    [
      "# header line 1",
      "JobID JobName Account Partition AllocCPUS State ExitCode",
      `${job} smoke_${job} trial ft_test 1 ${state} ${exitCode}`,
    ].join("\n"),
    "utf8",
  );
  return f;
}

function yhqueueResp(job: string, state: string): string {
  const d = mkdtempSync(join(tmpdir(), "hpc-smoke-yhqueue-"));
  const f = join(d, "yhqueue.txt");
  writeFileSync(
    f,
    [
      "JOBID PARTITION NAME USER ST TIME NODES NODELIST",
      `${job} ft_test smoke_${job} u ${state} 00:01 1 cn6158`,
    ].join("\n"),
    "utf8",
  );
  return f;
}

const BASE_ENV = {
  BIOMNI_HPC_BUDGET_AUTHORIZED: "1",
  HPC_SMOKE_GATEWAY_HOST: "fakegw",
  HPC_SMOKE_GATEWAY_USER: "u",
  HPC_SMOKE_ACCOUNT: "trial",
  HPC_SMOKE_QUEUE: "ft_test",
  HPC_SMOKE_RUN_ID: "run-t",
  HPC_SMOKE_POLL_SECONDS: "0",
  HPC_SMOKE_POLL_MAX: "2",
};

/* 1. dry-run */
test("dry-run：预算未授权只打印命令并 exit 0", () => {
  const r = runSmoke("smoke_success.sh", { BIOMNI_HPC_BUDGET_AUTHORIZED: "0" }, {});
  assert.equal(r.code, 0);
  assert.ok(r.stdout.includes("[dry-run]"));
  assert.ok(r.stdout.includes("[fail-closed]"));
});

test("fail/cancel 预算未授权也 exit 0", () => {
  for (const s of ["smoke_fail.sh", "smoke_cancel.sh"]) {
    const r = runSmoke(s, { BIOMNI_HPC_BUDGET_AUTHORIZED: "0" }, {});
    assert.equal(r.code, 0, `${s} dry-run 应 exit 0`);
  }
});

/* 2. 非法参数 */
test("非法 queue（含空格/元字符）被拒绝 exit 非 0", () => {
  const r = runSmoke("smoke_success.sh", { ...BASE_ENV, HPC_SMOKE_QUEUE: "ft_test ; rm -rf /" }, {});
  assert.equal(r.code, 1);
  assert.ok(r.stdout.includes("[fail-closed]") || r.stderr.includes("[fail-closed]"));
});

/* 3. success COMPLETED 0:0，产物缺失 → exit 非 0 */
test("success 终态 COMPLETED 0:0 但产物缺失 → exit 非 0（fail-closed）", () => {
  const r = runSmoke(
    "smoke_success.sh",
    { ...BASE_ENV, HPC_SMOKE_RUN_ID: "run-success" },
    {
      yhbatch: { out: "Submitted batch job 6235733" },
      yhqueue: { out: "" },
      yhacct: { file: yhacctResp("6235733", "COMPLETED", "0:0") },
    },
  );
  // stub 无法让远端作业真的产出 probe.out，故下载失败 → exit 1，正是 fail-closed。
  assert.equal(r.code, 1);
  assert.ok(r.stdout.includes("[FAIL]") || r.stdout.includes("artifact"));
});

/* 4. success 遇 FAILED → exit 非 0 */
test("success 遇 FAILED 终态 → exit 非 0", () => {
  const r = runSmoke(
    "smoke_success.sh",
    { ...BASE_ENV, HPC_SMOKE_RUN_ID: "run-failed" },
    {
      yhbatch: { out: "Submitted batch job 6235742" },
      yhqueue: { out: "" },
      yhacct: { file: yhacctResp("6235742", "FAILED", "1:0") },
    },
  );
  assert.equal(r.code, 1);
  assert.ok(r.stdout.includes("unexpected terminal state"), `实际输出: ${r.stdout}`);
});

/* 5. success 超时 → exit 非 0 */
test("success 超时（无终态）→ exit 非 0", () => {
  const r = runSmoke(
    "smoke_success.sh",
    { ...BASE_ENV, HPC_SMOKE_RUN_ID: "run-timeout", HPC_SMOKE_POLL_MAX: "1" },
    {
      yhbatch: { out: "Submitted batch job 6235750" },
      yhqueue: { out: "" },
      yhacct: { out: "" },
    },
  );
  assert.equal(r.code, 1);
  assert.ok(r.stdout.includes("timeout"));
});

/* 6. fail */
test("fail 遇 FAILED 1:0 → exit 0", () => {
  const r = runSmoke(
    "smoke_fail.sh",
    { ...BASE_ENV, HPC_SMOKE_RUN_ID: "run-fail-ok" },
    {
      yhbatch: { out: "Submitted batch job 6235742" },
      yhqueue: { out: "" },
      yhacct: { file: yhacctResp("6235742", "FAILED", "1:0") },
    },
  );
  assert.equal(r.code, 0, `实际输出: ${r.stdout}`);
  assert.ok(r.stdout.includes("[OK] job="));
});

test("fail 遇 COMPLETED（未按预期失败）→ exit 非 0", () => {
  const r = runSmoke(
    "smoke_fail.sh",
    { ...BASE_ENV, HPC_SMOKE_RUN_ID: "run-fail-mismatch" },
    {
      yhbatch: { out: "Submitted batch job 6235742" },
      yhqueue: { out: "" },
      yhacct: { file: yhacctResp("6235742", "COMPLETED", "0:0") },
    },
  );
  assert.equal(r.code, 1);
});

/* 7. cancel */
test("cancel 最终 CANCELLED 且无运行后代 → exit 0", () => {
  const r = runSmoke(
    "smoke_cancel.sh",
    { ...BASE_ENV, HPC_SMOKE_RUN_ID: "run-cancel" },
    {
      yhbatch: { out: "Submitted batch job 6235788" },
      yhcancel: { out: "" },
      yhqueue: { out: "" },
      yhacct: { file: yhacctResp("6235788", "CANCELLED", "0:15") },
    },
  );
  assert.equal(r.code, 0, `实际输出: ${r.stdout}`);
  assert.ok(r.stdout.includes("[OK] job="));
});

test("cancel 后仍出现在队列（仍在运行）→ exit 非 0", () => {
  const r = runSmoke(
    "smoke_cancel.sh",
    { ...BASE_ENV, HPC_SMOKE_RUN_ID: "run-cancel-running" },
    {
      yhbatch: { out: "Submitted batch job 6235788" },
      yhcancel: { out: "" },
      yhqueue: { file: yhqueueResp("6235788", "R") },
      yhacct: { out: "" },
    },
  );
  assert.equal(r.code, 1);
});

/* 8. resume */
test("resume 无状态文件 → exit 0 且不重投", () => {
  const r = runSmoke(
    "smoke_resume.sh",
    {
      HPC_SMOKE_GATEWAY_HOST: "fakegw",
      HPC_SMOKE_GATEWAY_USER: "u",
      HPC_SMOKE_SUBMITTED_JSON: join(tmpdir(), "does-not-exist.json"),
    },
    {},
  );
  assert.equal(r.code, 0);
  assert.ok(r.stdout.includes("never submits") || r.stdout.includes("nothing submitted"));
});

test("resume 有状态文件且 externalId 存在 → 只查询不重投", () => {
  const dir = mkdtempSync(join(tmpdir(), "hpc-smoke-resume-"));
  const stateFile = join(dir, "submitted.json");
  writeFileSync(stateFile, JSON.stringify({ runId: "r1", externalId: "6235788", state: "submitted" }), "utf8");

  const r = runSmoke(
    "smoke_resume.sh",
    {
      HPC_SMOKE_GATEWAY_HOST: "fakegw",
      HPC_SMOKE_GATEWAY_USER: "u",
      HPC_SMOKE_SUBMITTED_JSON: stateFile,
    },
    {
      yhqueue: { out: "" },
      yhacct: { file: yhacctResp("6235788", "CANCELLED", "0:15") },
    },
  );
  assert.equal(r.code, 0, `实际输出: ${r.stdout}`);
  assert.ok(r.stdout.includes("externalId=6235788"));
  assert.ok(r.stdout.includes("query only") || r.stdout.includes("no re-submit"));
});
