import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGenomeBundle } from "../src/lib/genomes/stage";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";

const VCF = [
  "##fileformat=VCFv4.2",
  "#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO",
  "chr1\t100\t.\tA\tG\t.\tPASS\t.",
  "chr1\t500\t.\tC\tT\t.\tPASS\t.",
  "",
].join("\n");

const SCRIPT = join(process.cwd(), "pipelines/tianhe/run_task.sh");

// `PATH=/usr/bin:/bin` is how the fail-closed cases prove "the tools are not
// there". On Windows that PATH also removes bash, so the spawn dies before the
// script runs; the ambient PATH still has no bwa/gatk/bcftools, which is the
// same precondition.
const NO_TOOLS_PATH = process.platform === "win32" ? (process.env.PATH ?? "") : "/usr/bin:/bin";

const WINDOWS = process.platform === "win32";

// `analysis.py` locates BWA/samtools/GATK with `shutil.which`, which on Windows
// only matches PATHEXT extensions — the mock tools here are extensionless
// scripts, so any case that needs one to actually run cannot work there. The
// fail-closed cases (tools absent) still run everywhere; Linux CI covers the rest.
const itPosix = WINDOWS ? it.skip : it;

/**
 * On Windows `spawnSync("bash")` resolves bash through `env.PATH`, and these
 * cases populate PATH with POSIX entries, so Node never finds it and the child
 * comes back with `status: null`. Spawn an absolute Git/MSYS bash instead —
 * `C:\WINDOWS\system32\bash.exe` is the WSL stub and cannot run these scripts.
 */
function bashExecutable(): string {
  if (!WINDOWS) return "bash";
  const patched = (process.env.PATH ?? "").split(";").filter(Boolean);
  const candidates = [
    "C:\\Program Files\\Git\\bin\\bash.exe",
    "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
    // Portable/embedded Git (WorkBuddy, scoop, portable installs) keeps bash one
    // of these three levels below a directory that is already on PATH.
    ...patched.flatMap((dir) => [
      `${dir}\\bash.exe`,
      `${dir}\\bin\\bash.exe`,
      `${dir}\\usr\\bin\\bash.exe`,
      `${dir}\\..\\bin\\bash.exe`,
      `${dir}\\..\\usr\\bin\\bash.exe`,
    ]),
  ];
  return candidates.find((candidate) => existsSync(candidate) && !/system32/i.test(candidate)) ?? "bash";
}

/** Rewrite one Windows absolute entry into the `/d/...` form MSYS can search. */
function msysEntry(entry: string): string {
  if (!WINDOWS || !/^[A-Za-z]:[\\/]/.test(entry)) return entry;
  // `E:\a\b` → `/e/a/b`: the drive letter becomes the root, so `:` is dropped.
  return `/${entry[0].toLowerCase()}${entry.slice(2).replace(/\\/g, "/")}`;
}

function runTask(workDir: string, pipelineId: string, extra: NodeJS.ProcessEnv = {}, cpus = "1") {
  // Skip micromamba activation: on a host with the real env (Tianhe) its bwa/samtools/gatk
  // would otherwise shadow the mock tools these tests put on PATH.
  // SAMTOOLS is pinned to the mock on PATH too: analysis.py otherwise prefers the center's
  // samtools 1.18 prefix, which exists on Tianhe.
  const mockSamtools = (extra.PATH || "").split(":").map((dir) => `${dir}/samtools`).find((p) => existsSync(p));
  // env.sh defaults GATK to the installed Tianhe wrapper. Pin it to the mock on PATH, or to a
  // nonexistent path when the test has no gatk, so a real GATK never shadows the test setup.
  const mockGatk = (extra.PATH || "").split(":").map((dir) => `${dir}/gatk`).find((p) => existsSync(p));
  const env = {
    ...process.env,
    TIANHE_MAMBA_BIN: "/nonexistent/micromamba",
    TIANHE_GATK: "/nonexistent/gatk",
    // env.sh looks for the aarch64 PairHMM under $HOME; keep a real build on the host out of the trace.
    ZS_GKL_NATIVE_DIR: "/nonexistent/gkl",
    ...(mockSamtools ? { SAMTOOLS: mockSamtools } : {}),
    ...(mockGatk ? { GATK: mockGatk } : {}),
    ...extra,
  };
  for (const key of ["ZS_SCRATCH_DIR", "ZS_PIPELINE_ID", "ZS_JOB_ID", "ZS_USER_ID", "ZS_SCRATCH_ROOT", "ZS_WGS_DRY_RUN", "ZS_METHOD", "ZS_VARIANT_MODE"]) {
    if (!(key in extra)) delete env[key];
  }
  const args = ["job_wgs", "user_ngs", cpus, "512", "00:05:00", "ft_test", workDir, "ignored", extra.ZS_REF_ROOT || "/tmp/unused-ref", "human", "GRCh38"];
  if (WINDOWS) {
    // Hand bash its own PATH in native form (MSYS converts it on startup) and
    // prepend the mock bin inside the shell, in POSIX form. Setting a mixed PATH
    // through `env` instead stops MSYS from converting it at all, so the mock
    // tools never become visible.
    const head = String(extra.PATH ?? "").split(":").filter(Boolean).map(msysEntry).join(":");
    env.PATH = process.env.PATH ?? "";
    const quote = (value: string) => `'${String(value).replaceAll("'", `'\\''`)}'`;
    const wrapper = `export PATH=${quote(head)}:$PATH; exec ${quote(msysEntry(SCRIPT))} ${args.map(quote).join(" ")}`;
    return spawnSync(bashExecutable(), ["--noprofile", "--norc", "-c", wrapper], { encoding: "utf8", env });
  }
  return spawnSync(bashExecutable(), [SCRIPT, ...args], { encoding: "utf8", env });
}

async function writeMockBin(bin: string, names: string[]) {
  await mkdir(bin, { recursive: true });
  const body = `#!/usr/bin/env python3
import os, sys
log = os.environ.get("WGS_TOOL_LOG", "")
args = sys.argv[1:]
if log:
    with open(log, "a", encoding="utf-8") as handle:
        handle.write(os.path.basename(sys.argv[0]) + "\\t" + "\\t".join(args) + "\\n")
name = os.path.basename(sys.argv[0])
vcf = """${VCF.replace(/\\/g, "\\\\").replace(/`/g, "\\`")}"""
def flag(token):
    if token in args:
        index = args.index(token)
        if index + 1 < len(args):
            return args[index + 1]
    return ""
if name in {"bwa", "bwa-mem2"}:
    if args and args[0] == "mem":
        # Real bwa refuses a read group with literal TAB bytes and writes no SAM.
        if chr(9) in flag("-R"):
            sys.stderr.write("[E::bwa_set_rg] the read group line contained literal <tab> characters -- replace with escaped tabs: \\\\t\\n")
            raise SystemExit(1)
        sys.stdout.write("@HD\\tVN:1.6\\tSO:coordinate\\n")
    raise SystemExit(0)
if name == "samtools":
    cmd = args[0] if args else ""
    if cmd == "sort":
        sys.stdin.buffer.read()
        out = flag("-o")
        if out:
            open(out, "wb").write(b"BAMmock\\n")
    elif cmd == "index" and len(args) > 1:
        open(args[1] + ".bai", "wb").write(b"BAI\\n")
    elif cmd == "faidx" and len(args) > 1:
        fai = os.environ.get("WGS_MOCK_FAI", "")
        open(args[1] + ".fai", "w", encoding="utf-8").write(fai if fai else "chr1\\t60\\t0\\t60\\t61\\n")
    elif cmd == "view" and "-H" in args:
        bam = os.path.basename(args[-1]).lower()
        sample = "tumor" if "tumor" in bam else "normal" if "normal" in bam else "sample"
        sys.stdout.write(f"@HD\\tVN:1.6\\n@RG\\tID:{sample}\\tSM:{sample}\\n")
    raise SystemExit(0)
if name == "gatk":
    # The real wrapper accepts --java-options <value> before the tool name.
    if args[:1] == ["--java-options"]:
        args = args[2:]
    cmd = args[0] if args else ""
    if cmd == "CreateSequenceDictionary":
        open(flag("-O"), "w", encoding="utf-8").write("@HD\\tVN:1.6\\n")
    elif cmd in {"HaplotypeCaller", "Mutect2"}:
        bad = os.environ.get("WGS_FAIL_SHARD", "")
        if bad and ("shard" + bad + ".vcf") in flag("-O"):
            sys.stderr.write("HaplotypeCaller: simulated shard failure\\n")
            raise SystemExit(3)
        open(flag("-O"), "w", encoding="utf-8").write(vcf)
    elif cmd == "MergeVcfs":
        parts = [args[i + 1] for i, token in enumerate(args) if token == "-I"]
        missing = [p for p in parts if not os.path.isfile(p)]
        if missing:
            sys.stderr.write("MergeVcfs: missing shard " + missing[0] + "\\n")
            raise SystemExit(1)
        open(flag("-O"), "w", encoding="utf-8").write(vcf)
    raise SystemExit(0)
if name == "bcftools":
    cmd = args[0] if args else ""
    if cmd == "mpileup":
        sys.stdout.write("##bcftools\\n")
    elif cmd == "call":
        sys.stdin.buffer.read()
        open(flag("-o"), "w", encoding="utf-8").write(vcf)
    raise SystemExit(0)
raise SystemExit(0)
`;
  for (const name of names) {
    const path = join(bin, name);
    await writeFile(path, body, "utf8");
    await chmod(path, 0o755);
  }
}

/**
 * Mock scheduler for the cross-node fan-out. `yhbatch` really runs the helper script it is
 * given (so the mock `gatk` writes that node's shard VCFs), and records the outcome that
 * `yhacct` later reports. `yhcancel` and every call are logged so tests can assert on them.
 */
async function writeMockScheduler(bin: string) {
  await mkdir(bin, { recursive: true });
  const sched = (body: string) => `#!/usr/bin/env python3
import os, sys, subprocess
state = os.environ["MOCK_SCHED_DIR"]
os.makedirs(state, exist_ok=True)
args = sys.argv[1:]
name = os.path.basename(sys.argv[0])
with open(os.path.join(state, "calls.log"), "a", encoding="utf-8") as h:
    h.write(name + "\\t" + "\\t".join(args) + "\\n")
${body}
`;
  const files: Record<string, string> = {
    yhbatch: sched(`
counter = os.path.join(state, "counter")
n = int(open(counter).read()) + 1 if os.path.exists(counter) else 7000
open(counter, "w").write(str(n))
if os.environ.get("MOCK_SCHED_REJECT"):
    sys.stderr.write("yhbatch: error: QOSMaxSubmitJobPerUserLimit\\n")
    raise SystemExit(1)
script = args[-1]
rc = subprocess.run(["bash", script], capture_output=True, text=True).returncode
if os.environ.get("MOCK_SCHED_FAIL_HELPER") and script.endswith("helper" + os.environ["MOCK_SCHED_FAIL_HELPER"] + ".sh"):
    rc = 1
open(os.path.join(state, "job" + str(n)), "w").write("COMPLETED" if rc == 0 else "FAILED")
print("Submitted batch job", n)
`),
    yhacct: sched(`
job = args[args.index("-j") + 1] if "-j" in args else ""
path = os.path.join(state, "job" + job)
print(open(path).read() if os.path.exists(path) else "PENDING")
`),
    yhcancel: sched(`
`),
  };
  // ln2 has `yhq`, ln3 and the compute nodes have `yhqueue`; analysis.py prefers yhqueue. Both are
  // mocked, otherwise a real yhqueue on the host would answer for a queue this test thinks is full.
  const queue = sched(`
print("\\n".join("1 ft_test x u R 0:01 1" for _ in range(int(os.environ.get("MOCK_SCHED_QUEUE", "0")))))
`);
  files.yhq = queue;
  files.yhqueue = queue;
  for (const [name, body] of Object.entries(files)) {
    const path = join(bin, name);
    await writeFile(path, body, "utf8");
    await chmod(path, 0o755);
  }
}

async function writeRef(root: string, kind: "bwa" | "mem2" | "fasta") {
  const build = join(root, "human", "GRCh38");
  await mkdir(join(build, "fasta"), { recursive: true });
  await mkdir(join(build, "bwa"), { recursive: true });
  const fasta = join(build, "fasta", "genome.fa");
  await writeFile(fasta, ">chr1\n" + "A".repeat(60) + "\n", "utf8");
  const prefix = join(build, "bwa", "genome");
  const suffixes = kind === "mem2"
    ? [".0123", ".amb", ".ann", ".bwt.2bit.64", ".pac"]
    : kind === "bwa"
      ? [".amb", ".ann", ".bwt", ".pac", ".sa"]
      : [];
  for (const suffix of suffixes) await writeFile(prefix + suffix, "idx\n", "utf8");
  await writeFile(
    join(build, "manifest.json"),
    JSON.stringify({
      species: "human",
      build: "GRCh38",
      fasta: "fasta/genome.fa",
      gtf: "gtf/genes.gtf",
      star: "star",
      bwa: "bwa/genome",
    }),
    "utf8",
  );
  return root;
}

async function pointGenome(workDir: string, pipelineId: string, refRoot: string, extra: Record<string, string> = {}) {
  await mkdir(join(workDir, "code"), { recursive: true });
  await writeFile(
    join(workDir, "code", "genome.json"),
    JSON.stringify({ species: "human", build: "GRCh38", genomeBuild: "GRCh38", refRoot }),
    "utf8",
  );
  await writeFile(
    join(workDir, "code", "task.json"),
    JSON.stringify({ pipelineId, species: "human", genomeBuild: "GRCh38", ...extra }),
    "utf8",
  );
}

describe("wgs/wes align and call", () => {
  it("still summarizes the demo called VCF and does not claim a caller ran", async () => {
    for (const id of ["wgs-v1", "wes-v1"] as const) {
      const workDir = await mkdtemp(join(tmpdir(), `called-${id}-`));
      try {
        assert.equal(await stageServerRunnerDemo(id, join(workDir, "in")), true, id);
        await writeGenomeBundle(workDir, { species: "human", build: "GRCh38", label: "Human GRCh38", source: "explicit" }, id);
        const ran = runTask(workDir, id);
        assert.equal(ran.status, 0, `${id}\n${ran.stdout}\n${ran.stderr}`);
        const qc = await readFile(join(workDir, "out", "variant_qc.tsv"), "utf8");
        if (id === "wes-v1") assert.match(qc, /wes\t5\t4\t1\t0\t4\t2\t2\t1\.0000\t2\t0\.4000/);
        else assert.match(qc, /wgs\t5\t4\t1\t0\t4\t2\t2\t1\.0000\tNA\tNA/);
        const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
        assert.match(report, /不是 BWA\/GATK\/bcftools/);
        assert.equal(/占位结果|变异呼叫/.test(report), false, report);
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    }
  });

  it("fail-closes FASTQ when BWA and GATK are absent and writes no success report", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "wgs-notools-"));
    try {
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "sample_R1.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await pointGenome(workDir, "wgs-v1", "/tmp/unused-ref");
      const ran = runTask(workDir, "wgs-v1", { PATH: NO_TOOLS_PATH });
      assert.notEqual(ran.status, 0);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /BWA|GATK/);
      await assert.rejects(() => readFile(join(workDir, "out", "REPORT.md"), "utf8"));
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("env.sh exports GATK from TIANHE_GATK only when executable and not already set", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gatk-env-"));
    try {
      const wrapper = join(dir, "gatk");
      await writeFile(wrapper, "#!/bin/sh\nexit 0\n", "utf8");
      await chmod(wrapper, 0o755);
      const probe = (extra: NodeJS.ProcessEnv) => {
        const env = { ...process.env, TIANHE_MAMBA_BIN: "/nonexistent/micromamba", ...extra };
        delete env.GATK;
        if ("GATK" in extra) env.GATK = extra.GATK;
        return spawnSync("bash", ["-c", `source ${JSON.stringify(join(process.cwd(), "pipelines/tianhe/env.sh"))}; tianhe_activate_envs >/dev/null; printf %s "\${GATK:-}"`], { encoding: "utf8", env }).stdout;
      };
      assert.equal(probe({ TIANHE_GATK: wrapper }), wrapper);
      assert.equal(probe({ TIANHE_GATK: join(dir, "missing") }), "");
      assert.equal(probe({ TIANHE_GATK: wrapper, GATK: "/custom/gatk" }), "/custom/gatk");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  itPosix("hands the requested CPU count to bwa and samtools (positional $3 must reach analysis.py)", async () => {
    const root = await mkdtemp(join(tmpdir(), "wgs-ref-"));
    const bin = await mkdtemp(join(tmpdir(), "wgs-bin-"));
    const workDir = await mkdtemp(join(tmpdir(), "wgs-cpus-"));
    const log = join(workDir, "tools.log");
    try {
      await writeRef(root, "bwa");
      await writeMockBin(bin, ["bwa", "samtools", "gatk", "bcftools"]);
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "sample_R1.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await writeFile(join(workDir, "in", "sample_R2.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await pointGenome(workDir, "wgs-v1", root);
      // ZS_CPUS is deliberately absent: yhbatch does not forward it, only $3 arrives.
      const ran = runTask(workDir, "wgs-v1", { PATH: `${bin}:/usr/bin:/bin`, WGS_TOOL_LOG: log, ZS_REF_ROOT: root }, "8");
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(log, "utf8");
      assert.match(trace, /^bwa\tmem\t-t\t8\t/m);
      assert.match(trace, /^samtools\tsort\t-@\t8\t/m);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(bin, { recursive: true, force: true });
      await rm(workDir, { recursive: true, force: true });
    }
  });

  itPosix("invokes BWA-MEM, samtools, and HaplotypeCaller when those tools exist", async () => {
    const root = await mkdtemp(join(tmpdir(), "wgs-ref-"));
    const bin = await mkdtemp(join(tmpdir(), "wgs-bin-"));
    const workDir = await mkdtemp(join(tmpdir(), "wgs-call-"));
    const log = join(workDir, "tools.log");
    try {
      await writeRef(root, "bwa");
      await writeMockBin(bin, ["bwa", "samtools", "gatk", "bcftools"]);
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "sample_R1.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await writeFile(join(workDir, "in", "sample_R2.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await pointGenome(workDir, "wgs-v1", root);
      const ran = runTask(workDir, "wgs-v1", {
        PATH: `${bin}:/usr/bin:/bin`,
        WGS_TOOL_LOG: log,
        ZS_REF_ROOT: root,
      });
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(log, "utf8");
      assert.match(trace, /^bwa\tmem\t/m);
      // Real bwa rejects literal TABs in -R; the argument must carry backslash-t.
      assert.ok(trace.includes("@RG\\tID:sample\\tSM:sample\\tPL:ILLUMINA"), "read group must use escaped \\t");
      assert.match(trace, /samtools\tsort\t/);
      assert.match(trace, /samtools\tindex\t/);
      assert.match(trace, /samtools\tfaidx\t/);
      assert.match(trace, /gatk\tCreateSequenceDictionary\t/);
      assert.match(trace, /gatk\tHaplotypeCaller\t/);
      assert.doesNotMatch(trace, /Mutect2|bcftools/);
      const stages = await readFile(join(workDir, "out", "stages.tsv"), "utf8");
      assert.match(stages, /align\tbwa\t/);
      assert.match(stages, /HaplotypeCaller/);
      const qc = await readFile(join(workDir, "out", "variant_qc.tsv"), "utf8");
      assert.match(qc, /wgs\t2\t2\t0\t0\t2\t2\t0\tNA\tNA\tNA/);
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      assert.match(report, /GATK HaplotypeCaller/);
      assert.equal(/占位结果|不是 BWA\/GATK\/bcftools/.test(report), false, report);
      assert.ok((await readFile(join(workDir, "out", "calls.vcf"), "utf8")).includes("chr1\t100"));
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(bin, { recursive: true, force: true });
      await rm(workDir, { recursive: true, force: true });
    }
  });

  describe("native PairHMM selection", () => {
    // analysis.py is imported as a module so the check does not depend on the host architecture
    // (env.sh only exports ZS_GKL_NATIVE_DIR on aarch64).
    function hcArgv(env: Record<string, string>) {
      const code = [
        "import importlib.util, json, sys",
        "from pathlib import Path",
        "spec = importlib.util.spec_from_file_location('analysis', sys.argv[1])",
        "mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)",
        "print(json.dumps(mod._hc_command('/opt/gatk', Path('/r/ref.fa'), Path('/w/s.bam'), Path('/w/o.vcf'))))",
      ].join("\n");
      const run = spawnSync("python3", ["-c", code, join(process.cwd(), "pipelines/tianhe/analysis.py")], {
        encoding: "utf8",
        env: { ...process.env, ZS_GKL_NATIVE_DIR: "", ZS_GKL_NATIVE: "", ...env },
      });
      assert.equal(run.status, 0, run.stderr);
      return JSON.parse(run.stdout.trim()) as string[];
    }

    async function libDir(files: string[]) {
      const dir = await mkdtemp(join(tmpdir(), "gkl-lib-"));
      for (const name of files) await writeFile(join(dir, name), "", "utf8");
      return dir;
    }

    itPosix("selects the native PairHMM explicitly when both libraries are present", async () => {
      const dir = await libDir(["libgkl_pairhmm.so", "libgkl_utils.so"]);
      try {
        const argv = hcArgv({ ZS_GKL_NATIVE_DIR: dir, ZS_CPUS: "16" });
        assert.deepEqual(argv.slice(0, 3), ["/opt/gatk", "--java-options", `-Djava.library.path=${dir}`]);
        assert.ok(argv.indexOf("--java-options") < argv.indexOf("HaplotypeCaller"), "wrapper options come before the tool name");
        assert.equal(argv[argv.indexOf("-pairHMM") + 1], "AVX_LOGLESS_CACHING");
        assert.equal(argv[argv.indexOf("--native-pair-hmm-threads") + 1], "16");
        assert.ok(!argv.includes("--smith-waterman"), "SW flag only when libgkl_smithwaterman.so exists");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    itPosix("enables native Smith-Waterman when the drop-in library is present", async () => {
      const dir = await libDir(["libgkl_pairhmm.so", "libgkl_utils.so", "libgkl_smithwaterman.so"]);
      try {
        const argv = hcArgv({ ZS_GKL_NATIVE_DIR: dir, ZS_CPUS: "8" });
        assert.equal(argv[argv.indexOf("--native-pair-hmm-threads") + 1], "8");
        assert.deepEqual(argv.slice(argv.indexOf("--smith-waterman")), ["--smith-waterman", "AVX_ENABLED"]);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    itPosix("keeps GATK's default PairHMM when a library is missing, the dir is unset, or it is switched off", async () => {
      const half = await libDir(["libgkl_pairhmm.so"]);
      const full = await libDir(["libgkl_pairhmm.so", "libgkl_utils.so"]);
      try {
        for (const env of [{ ZS_GKL_NATIVE_DIR: half }, { ZS_GKL_NATIVE_DIR: "/nonexistent/gkl" }, {}, { ZS_GKL_NATIVE_DIR: full, ZS_GKL_NATIVE: "0" }]) {
          const argv = hcArgv(env);
          assert.deepEqual(argv, ["/opt/gatk", "HaplotypeCaller", "-R", "/r/ref.fa", "-I", "/w/s.bam", "-O", "/w/o.vcf"]);
        }
      } finally {
        await rm(half, { recursive: true, force: true });
        await rm(full, { recursive: true, force: true });
      }
    });
  });

  async function scatterRun(fai: string, cpus: string, extraEnv: Record<string, string> = {}) {
    const root = await mkdtemp(join(tmpdir(), "wgs-ref-"));
    const bin = await mkdtemp(join(tmpdir(), "wgs-bin-"));
    const workDir = await mkdtemp(join(tmpdir(), "wgs-scatter-"));
    const log = join(workDir, "tools.log");
    await writeRef(root, "bwa");
    await writeMockBin(bin, ["bwa", "samtools", "gatk", "bcftools"]);
    await writeMockScheduler(bin);
    await mkdir(join(workDir, "in"), { recursive: true });
    await writeFile(join(workDir, "in", "sample_R1.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
    await writeFile(join(workDir, "in", "sample_R2.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
    await pointGenome(workDir, "wgs-v1", root);
    const sched = join(workDir, "sched");
    const ran = runTask(
      workDir,
      "wgs-v1",
      {
        PATH: `${bin}:/usr/bin:/bin`,
        WGS_TOOL_LOG: log,
        ZS_REF_ROOT: root,
        WGS_MOCK_FAI: fai,
        MOCK_SCHED_DIR: sched,
        ZS_FANOUT_POLL_SEC: "0",
        ...extraEnv,
      },
      cpus,
    );
    const cleanup = async () => {
      await rm(root, { recursive: true, force: true });
      await rm(bin, { recursive: true, force: true });
      await rm(workDir, { recursive: true, force: true });
    };
    return { ran, log, workDir, sched, cleanup };
  }

  const HUMAN_FAI = [
    ["chr1", 248956422], ["chr2", 242193529], ["chr3", 198295559], ["chr4", 190214555], ["chr5", 181538259],
    ["chr6", 170805979], ["chr7", 159345973], ["chr8", 145138636], ["chr9", 138394717], ["chr10", 133797422],
    ["chr11", 135086622], ["chr12", 133275309], ["chr13", 114364328], ["chr14", 107043718], ["chr15", 101991189],
    ["chr16", 90338345], ["chr17", 83257441], ["chr18", 80373285], ["chr19", 58617616], ["chr20", 64444167],
    ["chr21", 46709983], ["chr22", 50818468], ["chrX", 156040895], ["chrY", 57227415],
  ].map(([name, len]) => `${name}\t${len}\t0\t60\t61`).join("\n") + "\n";

  itPosix("scatters HaplotypeCaller by contig on a large genome and merges the shards", async () => {
    const { ran, log, workDir, cleanup } = await scatterRun(HUMAN_FAI, "16", { ZS_HC_FANOUT: "0" });
    try {
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(log, "utf8");
      const calls = trace.split("\n").filter((line) => line.startsWith("gatk\tHaplotypeCaller\t"));
      assert.equal(calls.length, 4, "16 cpus / 4 threads per shard");
      const seen = calls.flatMap((line) => line.split("\t").filter((_, i, all) => all[i - 1] === "-L"));
      assert.equal(new Set(seen).size, 24, "every contig is called exactly once");
      assert.equal(seen.length, 24);
      assert.match(trace, /gatk\tMergeVcfs\t/);
      const stages = await readFile(join(workDir, "out", "stages.tsv"), "utf8");
      assert.match(stages, /\nmerge\tgatk\t/);
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      assert.match(report, /4 个并行分片/);
    } finally {
      await cleanup();
    }
  });

  itPosix("does not scatter a genome too small to amortise shard start-up, nor with one cpu", async () => {
    const small = await scatterRun("chrM\t16569\t0\t60\t61\nchr1\t60\t0\t60\t61\n", "16");
    try {
      assert.equal(small.ran.status, 0, `${small.ran.stdout}\n${small.ran.stderr}`);
      const trace = await readFile(small.log, "utf8");
      assert.equal(trace.split("\n").filter((l) => l.startsWith("gatk\tHaplotypeCaller\t")).length, 1);
      assert.doesNotMatch(trace, /MergeVcfs/);
    } finally {
      await small.cleanup();
    }
    const one = await scatterRun(HUMAN_FAI, "1");
    try {
      assert.equal(one.ran.status, 0, `${one.ran.stdout}\n${one.ran.stderr}`);
      const trace = await readFile(one.log, "utf8");
      assert.equal(trace.split("\n").filter((l) => l.startsWith("gatk\tHaplotypeCaller\t")).length, 1);
    } finally {
      await one.cleanup();
    }
  });

  itPosix("fails the job when one shard fails instead of merging a partial result", async () => {
    const { ran, cleanup } = await scatterRun(HUMAN_FAI, "16", { ZS_HC_SHARDS: "3", WGS_FAIL_SHARD: "1", ZS_HC_FANOUT: "0" });
    try {
      assert.notEqual(ran.status, 0, "a failed shard must fail the job");
      assert.match(`${ran.stdout}${ran.stderr}`, /命令失败/);
      assert.doesNotMatch(`${ran.stdout}${ran.stderr}`, /MergeVcfs/);
    } finally {
      await cleanup();
    }
  });

  const calledContigs = (trace: string) =>
    trace
      .split("\n")
      .filter((line) => line.startsWith("gatk\tHaplotypeCaller\t"))
      .flatMap((line) => line.split("\t").filter((_, i, all) => all[i - 1] === "-L"));

  itPosix("fans HaplotypeCaller out over extra nodes, calls every contig once, and merges all parts", async () => {
    const { ran, log, workDir, sched, cleanup } = await scatterRun(HUMAN_FAI, "16", { ZS_HC_NODES: "3" });
    try {
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const calls = await readFile(join(sched, "calls.log"), "utf8");
      const submits = calls.split("\n").filter((l) => l.startsWith("yhbatch\t"));
      assert.equal(submits.length, 2, "leader + 2 helper jobs = 3 nodes");
      for (const line of submits) {
        assert.match(line, /-N\t1\t-n\t16\t-p\tft_test/);
      }
      const trace = await readFile(log, "utf8");
      const seen = calledContigs(trace);
      assert.equal(seen.length, 24);
      assert.equal(new Set(seen).size, 24, "every contig is called exactly once across all nodes");
      const merge = trace.split("\n").find((l) => l.startsWith("gatk\tMergeVcfs\t")) ?? "";
      const parts = merge.split("\t").filter((_, i, all) => all[i - 1] === "-I");
      assert.ok(parts.length >= 3, "merge reads the shards of every node");
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      assert.match(report, /跨 3 个节点并行/);
    } finally {
      await cleanup();
    }
  });

  itPosix("fails the job and cancels helpers when a helper node fails", async () => {
    const { ran, workDir, sched, cleanup } = await scatterRun(HUMAN_FAI, "16", {
      ZS_HC_NODES: "3",
      MOCK_SCHED_FAIL_HELPER: "2",
    });
    try {
      assert.notEqual(ran.status, 0, "a failed helper must fail the job");
      assert.match(`${ran.stdout}${ran.stderr}`, /helper 2 job \d+ ended FAILED/);
      const calls = await readFile(join(sched, "calls.log"), "utf8");
      assert.match(calls, /^yhcancel\t/m, "leftover helpers are cancelled");
      assert.equal(existsSync(join(workDir, "out", "calls.vcf")), false, "no partial result is delivered");
    } finally {
      await cleanup();
    }
  });

  itPosix("fails closed when the scheduler refuses a helper, and never calls on a partial set", async () => {
    const { ran, log, cleanup } = await scatterRun(HUMAN_FAI, "16", { ZS_HC_NODES: "2", MOCK_SCHED_REJECT: "1" });
    try {
      assert.notEqual(ran.status, 0);
      assert.match(`${ran.stdout}${ran.stderr}`, /helper submit failed/);
      const trace = await readFile(log, "utf8").catch(() => "");
      assert.doesNotMatch(trace, /MergeVcfs/);
    } finally {
      await cleanup();
    }
  });

  itPosix("fans out by default only when the work is large enough that extra nodes pay for themselves", async () => {
    // 3.1 Gb of human genome is hours of calling on one node: extra nodes clear the 75% bar.
    const human = await scatterRun(HUMAN_FAI, "16");
    try {
      assert.equal(human.ran.status, 0, `${human.ran.stdout}\n${human.ran.stderr}`);
      const calls = await readFile(join(human.sched, "calls.log"), "utf8");
      assert.equal(calls.split("\n").filter((l) => l.startsWith("yhbatch\t")).length, 7, "8 nodes = leader + 7 helpers");
      assert.equal(new Set(calledContigs(await readFile(human.log, "utf8"))).size, 24);
    } finally {
      await human.cleanup();
    }
    // 60 Mb across 4 contigs scatters inside the node but is minutes of work: no extra jobs.
    const mid = await scatterRun(
      ["a", "b", "c", "d"].map((n) => `${n}\t15000000\t0\t60\t61`).join("\n") + "\n",
      "16",
    );
    try {
      assert.equal(mid.ran.status, 0, `${mid.ran.stdout}\n${mid.ran.stderr}`);
      const midLog = join(mid.sched, "calls.log");
      assert.equal(existsSync(midLog) && /yhbatch/.test(await readFile(midLog, "utf8")), false, "no extra job submitted");
    } finally {
      await mid.cleanup();
    }
  });

  itPosix("does not fan out when the queue has no free submit slots, and can be turned off", async () => {
    const full = await scatterRun(HUMAN_FAI, "16", { MOCK_SCHED_QUEUE: "19" });
    try {
      assert.equal(full.ran.status, 0, `${full.ran.stdout}\n${full.ran.stderr}`);
      assert.equal(existsSync(join(full.sched, "calls.log")) && /yhbatch/.test(await readFile(join(full.sched, "calls.log"), "utf8")), false);
    } finally {
      await full.cleanup();
    }
    const off = await scatterRun(HUMAN_FAI, "16", { ZS_HC_FANOUT: "0" });
    try {
      assert.equal(off.ran.status, 0, `${off.ran.stdout}\n${off.ran.stderr}`);
      assert.equal(existsSync(join(off.sched, "calls.log")) && /yhbatch/.test(await readFile(join(off.sched, "calls.log"), "utf8")), false);
    } finally {
      await off.cleanup();
    }
  });

  itPosix("passes the WES capture BED to HaplotypeCaller and counts on-target sites", async () => {
    const root = await mkdtemp(join(tmpdir(), "wes-ref-"));
    const bin = await mkdtemp(join(tmpdir(), "wes-bin-"));
    const workDir = await mkdtemp(join(tmpdir(), "wes-call-"));
    const log = join(workDir, "tools.log");
    try {
      await writeRef(root, "bwa");
      await writeMockBin(bin, ["bwa", "samtools", "gatk"]);
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "sample.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await writeFile(join(workDir, "in", "targets.bed"), "chr1\t90\t150\n", "utf8");
      await pointGenome(workDir, "wes-v1", root);
      const ran = runTask(workDir, "wes-v1", { PATH: `${bin}:/usr/bin:/bin`, WGS_TOOL_LOG: log, ZS_REF_ROOT: root });
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(log, "utf8");
      assert.match(trace, /HaplotypeCaller/);
      assert.match(trace, /-L\t.*targets\.bed/);
      const qc = await readFile(join(workDir, "out", "variant_qc.tsv"), "utf8");
      assert.match(qc, /wes\t2\t2\t0\t0\t2\t2\t0\tNA\t1\t0\.5000/);
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      assert.match(report, /靶区 BED：targets\.bed/);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(bin, { recursive: true, force: true });
      await rm(workDir, { recursive: true, force: true });
    }
  });

  itPosix("sorts an existing BAM and skips alignment", async () => {
    const root = await mkdtemp(join(tmpdir(), "bam-ref-"));
    const bin = await mkdtemp(join(tmpdir(), "bam-bin-"));
    const workDir = await mkdtemp(join(tmpdir(), "bam-call-"));
    const log = join(workDir, "tools.log");
    try {
      await writeRef(root, "fasta");
      await writeMockBin(bin, ["bwa", "samtools", "gatk"]);
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "sample.bam"), "not-a-real-bam\n", "utf8");
      await pointGenome(workDir, "wgs-v1", root);
      const ran = runTask(workDir, "wgs-v1", { PATH: `${bin}:/usr/bin:/bin`, WGS_TOOL_LOG: log, ZS_REF_ROOT: root });
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(log, "utf8");
      assert.doesNotMatch(trace, /\tmem\t/);
      assert.match(trace, /samtools\tsort\t/);
      assert.match(trace, /HaplotypeCaller/);
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      assert.match(report, /未重新比对/);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(bin, { recursive: true, force: true });
      await rm(workDir, { recursive: true, force: true });
    }
  });

  itPosix("sorts tumor and normal BAMs and calls Mutect2 with the normal SM", async () => {
    const root = await mkdtemp(join(tmpdir(), "mutbam-ref-"));
    const bin = await mkdtemp(join(tmpdir(), "mutbam-bin-"));
    const workDir = await mkdtemp(join(tmpdir(), "mutbam-work-"));
    const log = join(workDir, "tools.log");
    try {
      await writeRef(root, "fasta");
      await writeMockBin(bin, ["samtools", "gatk"]);
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "tumor.bam"), "tumor-bam\n", "utf8");
      await writeFile(join(workDir, "in", "normal.bam"), "normal-bam\n", "utf8");
      await pointGenome(workDir, "wes-v1", root, { mode: "somatic" });
      const ran = runTask(workDir, "wes-v1", { PATH: `${bin}:/usr/bin:/bin`, WGS_TOOL_LOG: log, ZS_REF_ROOT: root });
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(log, "utf8");
      assert.match(trace, /samtools\tview\t-H\t/);
      assert.match(trace, /gatk\tMutect2\t/);
      assert.match(trace, /-normal\tnormal\t/);
      assert.doesNotMatch(trace, /\tmem\t/);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(bin, { recursive: true, force: true });
      await rm(workDir, { recursive: true, force: true });
    }
  });

  itPosix("decompresses gzipped FASTQ into BWA-MEM", async () => {
    const root = await mkdtemp(join(tmpdir(), "gz-ref-"));
    const bin = await mkdtemp(join(tmpdir(), "gz-bin-"));
    const workDir = await mkdtemp(join(tmpdir(), "gz-work-"));
    const log = join(workDir, "tools.log");
    try {
      await writeRef(root, "bwa");
      await writeMockBin(bin, ["bwa", "samtools", "gatk"]);
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "sample.fastq.gz"), gzipSync(Buffer.from("@r\nACGT\n+\n!!!!\n", "utf8")));
      await pointGenome(workDir, "wgs-v1", root);
      const ran = runTask(workDir, "wgs-v1", { PATH: `${bin}:/usr/bin:/bin`, WGS_TOOL_LOG: log, ZS_REF_ROOT: root });
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const stages = await readFile(join(workDir, "out", "stages.tsv"), "utf8");
      assert.match(stages, /gzip -dc/);
      assert.match(await readFile(log, "utf8"), /bwa\tmem\t/);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(bin, { recursive: true, force: true });
      await rm(workDir, { recursive: true, force: true });
    }
  });

  itPosix("runs Mutect2 when tumor and normal FASTQ are both present", async () => {
    const root = await mkdtemp(join(tmpdir(), "mut-ref-"));
    const bin = await mkdtemp(join(tmpdir(), "mut-bin-"));
    const workDir = await mkdtemp(join(tmpdir(), "mut-call-"));
    const log = join(workDir, "tools.log");
    try {
      await writeRef(root, "bwa");
      await writeMockBin(bin, ["bwa", "samtools", "gatk"]);
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "tumor_R1.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await writeFile(join(workDir, "in", "normal_R1.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await pointGenome(workDir, "wgs-v1", root);
      const ran = runTask(workDir, "wgs-v1", { PATH: `${bin}:/usr/bin:/bin`, WGS_TOOL_LOG: log, ZS_REF_ROOT: root });
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(log, "utf8");
      assert.match(trace, /gatk\tMutect2\t/);
      assert.match(trace, /-normal\tnormal\t/);
      assert.doesNotMatch(trace, /HaplotypeCaller/);
      const mems = trace.split("\n").filter((line) => line.startsWith("bwa\tmem\t"));
      assert.equal(mems.length, 2);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(bin, { recursive: true, force: true });
      await rm(workDir, { recursive: true, force: true });
    }
  });

  itPosix("uses bcftools only when GATK is absent and was not named", async () => {
    const root = await mkdtemp(join(tmpdir(), "bcf-ref-"));
    const bin = await mkdtemp(join(tmpdir(), "bcf-bin-"));
    const workDir = await mkdtemp(join(tmpdir(), "bcf-call-"));
    const log = join(workDir, "tools.log");
    try {
      await writeRef(root, "bwa");
      await writeMockBin(bin, ["bwa", "samtools", "bcftools"]);
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "sample.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await pointGenome(workDir, "wgs-v1", root);
      const ran = runTask(workDir, "wgs-v1", { PATH: `${bin}:/usr/bin:/bin`, WGS_TOOL_LOG: log, ZS_REF_ROOT: root });
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(log, "utf8");
      assert.match(trace, /bcftools\tmpileup\t/);
      assert.match(trace, /bcftools\tcall\t/);
      assert.doesNotMatch(trace, /HaplotypeCaller|Mutect2/);
      const report = await readFile(join(workDir, "out", "REPORT.md"), "utf8");
      assert.match(report, /回退到 bcftools/);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(bin, { recursive: true, force: true });
      await rm(workDir, { recursive: true, force: true });
    }
  });

  itPosix("does not fall back to bcftools when GATK was named and is missing", async () => {
    const bin = await mkdtemp(join(tmpdir(), "named-gatk-"));
    const workDir = await mkdtemp(join(tmpdir(), "named-gatk-work-"));
    const log = join(workDir, "tools.log");
    try {
      await writeMockBin(bin, ["bwa", "samtools", "bcftools"]);
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "sample.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await pointGenome(workDir, "wgs-v1", "/tmp/unused-ref", { method: "gatk" });
      const ran = runTask(workDir, "wgs-v1", { PATH: `${bin}:/usr/bin:/bin`, WGS_TOOL_LOG: log });
      assert.notEqual(ran.status, 0);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /不会改用 bcftools/);
      await assert.rejects(() => readFile(join(workDir, "out", "REPORT.md"), "utf8"));
      await assert.rejects(() => readFile(log, "utf8"));
    } finally {
      await rm(bin, { recursive: true, force: true });
      await rm(workDir, { recursive: true, force: true });
    }
  });

  itPosix("dry-run writes the stage plan and does not invoke tools or a success report", async () => {
    const root = await mkdtemp(join(tmpdir(), "dry-ref-"));
    const bin = await mkdtemp(join(tmpdir(), "dry-bin-"));
    const workDir = await mkdtemp(join(tmpdir(), "dry-work-"));
    const log = join(workDir, "tools.log");
    try {
      await writeRef(root, "mem2");
      await writeMockBin(bin, ["bwa-mem2", "samtools", "gatk"]);
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "sample.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await pointGenome(workDir, "wes-v1", root);
      const ran = runTask(workDir, "wes-v1", {
        PATH: `${bin}:/usr/bin:/bin`,
        WGS_TOOL_LOG: log,
        ZS_REF_ROOT: root,
        ZS_WGS_DRY_RUN: "1",
      });
      assert.equal(ran.status, 2, `${ran.stdout}\n${ran.stderr}`);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /没有变异结果/);
      const stages = await readFile(join(workDir, "out", "stages.tsv"), "utf8");
      assert.match(stages, /bwa-mem2/);
      assert.match(stages, /HaplotypeCaller/);
      await assert.rejects(() => readFile(join(workDir, "out", "REPORT.md"), "utf8"));
      await assert.rejects(() => readFile(log, "utf8"));
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(bin, { recursive: true, force: true });
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("fail-closes a named caller that is not wired, and CRAM", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "deep-"));
    try {
      await mkdir(join(workDir, "in"), { recursive: true });
      await writeFile(join(workDir, "in", "sample.fastq"), "@r\nACGT\n+\n!!!!\n", "utf8");
      await pointGenome(workDir, "wgs-v1", "/tmp/unused-ref", { method: "deepvariant" });
      const ran = runTask(workDir, "wgs-v1", { PATH: NO_TOOLS_PATH });
      assert.notEqual(ran.status, 0);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /DeepVariant/);
      await assert.rejects(() => readFile(join(workDir, "out", "REPORT.md"), "utf8"));
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }

    const cram = await mkdtemp(join(tmpdir(), "cram-"));
    try {
      await mkdir(join(cram, "in"), { recursive: true });
      await writeFile(join(cram, "in", "sample.cram"), "cram\n", "utf8");
      await pointGenome(cram, "wes-v1", "/tmp/unused-ref");
      const ran = runTask(cram, "wes-v1", { PATH: NO_TOOLS_PATH });
      assert.notEqual(ran.status, 0);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /CRAM/);
      await assert.rejects(() => readFile(join(cram, "out", "REPORT.md"), "utf8"));
    } finally {
      await rm(cram, { recursive: true, force: true });
    }
  });
});
