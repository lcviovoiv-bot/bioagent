import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";

// chipseq-v1 / atac-bulk-v1 / methylation-v1 / hic-v1 route FASTQ through
// pipelines/tianhe/upstream.py. These tests stage a fake reference tree and a mock ngs_up
// toolchain, then assert on the argv each tool received, so no real aligner, peak caller,
// Bismark index, or pairtools install is touched.
const SCRIPT = join(process.cwd(), "pipelines/tianhe/run_task.sh");
const SPECIES = "yeast";
const BUILD = "R64-1-1";
const NARROW_PEAK = "chrI\t10\t60\tTP53_promoter\t100\t.\t3.50000\t4.20000\t5.00000\t25\n";
const METADATA = "sample\tgroup\nko1\tko\nko2\tko\nwt1\twt\nwt2\twt\n";
const READS = "@r\nACGT\n+\n!!!!\n";

/**
 * One mock per ngs_up tool. Each one records `basename argv...` in $UP_TOOL_LOG and then
 * produces the files upstream.py insists on (`*_peaks.narrowPeak`, `*.dedup.bam`,
 * `*.final.bam`, `*.bismark.cov.gz`, `*.deduplicated.bam`, `*.pairs.gz`, `*.cool`, `*.hic`).
 * BAM/cool/hic payloads only have to be non-empty; samtools `view -c` has to print an integer.
 */
const MOCK_TOOLS = `#!/usr/bin/env python3
import gzip
import os
import re
import sys

args = sys.argv[1:]
name = os.path.basename(sys.argv[0])
log = os.environ.get("UP_TOOL_LOG", "")
if log:
    with open(log, "a", encoding="utf-8") as handle:
        handle.write(name + "\\t" + "\\t".join(args) + "\\n")


def flag(token, default=""):
    if token in args:
        index = args.index(token)
        if index + 1 < len(args):
            return args[index + 1]
    return default


def sample_stem(path):
    stem = os.path.basename(path).split(".")[0]
    stem = stem.split("_bismark_bt2")[0]
    return re.sub(r"_[Rr][12]$", "", stem)


def write(path, payload):
    folder = os.path.dirname(path)
    if folder:
        os.makedirs(folder, exist_ok=True)
    if isinstance(payload, bytes):
        with open(path, "wb") as handle:
            handle.write(payload)
    else:
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(payload)


if name == "bowtie2":
    # Bowtie2 writes its summary to stderr; upstream.py redirects it into *.bowtie2.log.
    sys.stdout.write("@HD\\tVN:1.6\\tSO:unsorted\\n")
    sys.stderr.write("1000 reads; of these:\\n  1000 (100.00%) aligned concordantly exactly 1 time\\n97.50% overall alignment rate\\n")
elif name == "samtools":
    cmd = args[0] if args else ""
    if cmd in {"fixmate", "sort"}:
        sys.stdin.buffer.read()
        if "-o" in args:
            write(flag("-o"), b"BAM.mock\\n")
        else:
            sys.stdout.buffer.write(b"BAM.mock\\n")
    elif cmd == "markdup":
        sys.stdin.buffer.read()
        write(flag("-f", "markdup.txt"), "READ: 2000\\nDUPLICATE TOTAL: 250\\n")
        write(args[-1], b"BAM.mock\\n")
    elif cmd == "index":
        write(args[-1] + ".bai", b"BAI.mock\\n")
    elif cmd == "view" and "-c" in args:
        print("420")
    elif cmd == "view":
        write(flag("-o", "view.bam"), b"BAM.mock\\n")
elif name == "macs3":
    if "--version" in args:
        print("macs3 3.1.0")
    elif args[:1] == ["callpeak"]:
        stem = flag("-n", "chip")
        write(os.path.join(flag("--outdir", "."), stem + "_peaks.narrowPeak"),
              "chrI\\t10\\t60\\tpeak_1\\t100\\t.\\t3.50000\\t4.20000\\t5.00000\\t25\\n"
              "chrI\\t200\\t260\\tpeak_2\\t100\\t.\\t3.10000\\t4.00000\\t4.80000\\t30\\n")
elif name == "bedtools":
    sys.stdin.read()
    if args[:1] == ["merge"]:
        sys.stdout.write("chrI\\t10\\t60\\nchrI\\t200\\t260\\n")
    elif args[:1] == ["multicov"]:
        bams = []
        if "-bams" in args:
            index = args.index("-bams") + 1
            while index < len(args) and not args[index].startswith("-"):
                bams.append(args[index])
                index += 1
        with open(flag("-bed"), encoding="utf-8") as handle:
            for row, line in enumerate(handle.read().splitlines()):
                if line.strip():
                    chrom, start, end = line.split("\\t")[:3]
                    counts = [str(60 + 10 * (i + 1) + row) for i in range(len(bams))]
                    sys.stdout.write("\\t".join([chrom, start, end] + counts) + "\\n")
elif name == "bismark":
    cmd = args[0] if args else ""
    # align/extract take -o; dedup names the same directory --output_dir.
    outdir = flag("-o") or flag("--output_dir") or "."
    os.makedirs(outdir, exist_ok=True)
    if cmd == "align":
        stem = sample_stem(flag("-1", args[-1]))
        write(os.path.join(outdir, stem + "_bismark_bt2_pe.bam"), b"BAM.mock\\n")
        write(os.path.join(outdir, stem + "_PE_report.txt"),
              "Sequence pairs analysed in total:\\t1000\\n"
              "Mapping efficiency:\\t88.5%\\n")
    elif cmd == "dedup":
        stem = sample_stem(args[-1])
        write(args[-1] + ".deduplicated.bam", b"BAM.mock\\n")
        write(os.path.join(outdir, stem + "_deduplication_report.txt"),
              "Total number duplicated alignments removed:\\t120 (12.0%)\\n")
    elif cmd == "extract":
        cov = {
            "wt1": "chrI\\t5\\t10\\t40.00\\t4\\t6\\nchrI\\t20\\t25\\t50.00\\t1\\t1\\nchrI\\t40\\t45\\t80.00\\t8\\t2\\n",
            "wt2": "chrI\\t5\\t10\\t50.00\\t5\\t5\\n",
            "ko1": "chrI\\t5\\t10\\t90.00\\t9\\t1\\n",
            "ko2": "chrI\\t5\\t10\\t10.00\\t1\\t9\\n",
        }
        stem = sample_stem(args[-1])
        with gzip.open(os.path.join(outdir, stem + ".bismark.cov.gz"), "wt", encoding="utf-8") as handle:
            handle.write(cov.get(stem, cov["wt2"]))
elif name == "bwa":
    sys.stdout.write("@HD\\tVN:1.6\\tSO:unsorted\\n")
elif name == "pairtools":
    sys.stdin.read()
    if args[:1] == ["dedup"]:
        with gzip.open(flag("-o", "out.pairs.gz"), "wt", encoding="utf-8") as handle:
            handle.write("## pairs format v1.0.0\\n")
            handle.write("#columns: readID chrom1 pos1 chrom2 pos2 strand1 strand2 pair_type\\n")
            handle.write("read1\\tchrI\\t10\\tchrI\\t20\\t+\\t+\\tUU\\n")
        write(flag("--output-stats", "dedup.stats"),
              "total\\t100\\ntotal_mapped\\t80\\ntotal_dups\\t10\\ntotal_nodups\\t70\\ncis\\t60\\ntrans\\t10\\n")
elif name == "cooler":
    if args[:1] == ["cload"]:
        write(args[-1], b"COOL.mock\\n")
    elif args[:1] == ["dump"]:
        sys.stdout.write("chrI\\t0\\t1000000\\tchrI\\t0\\t1000000\\t7\\n")
        sys.stdout.write("chrI\\t0\\t1000000\\tchrII\\t0\\t1000000\\t3\\n")
elif name == "juicer_tools":
    write(args[-2], b"HIC.mock\\n")
`;

type Scratch = { root: string; bin: string; work: string; log: string; cleanup: () => Promise<void> };

async function scratch(label: string): Promise<Scratch> {
  const root = await mkdtemp(join(tmpdir(), `${label}-ref-`));
  const bin = await mkdtemp(join(tmpdir(), `${label}-bin-`));
  const work = await mkdtemp(join(tmpdir(), `${label}-work-`));
  return {
    root,
    bin,
    work,
    log: join(work, "tools.log"),
    cleanup: async () => {
      for (const dir of [root, bin, work]) await rm(dir, { recursive: true, force: true });
    },
  };
}

/**
 * $1 job $2 user $3 cpus $4 mem $5 wall $6 queue $7 scratch $8 ignored $9 refroot $10 species $11 build.
 * TIANHE_MAMBA_ROOT is parked on a nonexistent root so env.sh's default ngs_up prefix (a real
 * Tianhe install, or a developer's ~/biomni-e1) can never shadow the mocks staged by a test.
 */
function runTask(workDir: string, refRoot: string, extra: NodeJS.ProcessEnv = {}) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TIANHE_MAMBA_BIN: "/nonexistent/micromamba",
    TIANHE_MAMBA_ROOT: "/nonexistent/mamba-root",
    TIANHE_GATK: "/nonexistent/gatk",
    ZS_GKL_NATIVE_DIR: "/nonexistent/gkl",
    ...extra,
  };
  for (const key of [
    "ZS_SCRATCH_DIR",
    "ZS_PIPELINE_ID",
    "ZS_JOB_ID",
    "ZS_USER_ID",
    "ZS_SCRATCH_ROOT",
    "ZS_NGS_UP_BIN",
    "ZS_METHOD",
    "ZS_PEAK_MODE",
    "ZS_QVALUE",
    "ZS_GENOME_SIZE",
    "ZS_MIN_COVERAGE",
    "ZS_METH_LIBRARY",
    "ZS_HIC_RESOLUTION",
    "ZS_HIC_CONTACTS",
    "ZS_HIC_JUICER",
    "ZS_CPUS",
  ]) {
    if (!(key in extra)) delete env[key];
  }
  return spawnSync(
    "bash",
    [SCRIPT, "job_up", "user_ngs", "4", "8192", "00:30:00", "ft_test", workDir, "ignored", refRoot, SPECIES, BUILD],
    { encoding: "utf8", env },
  );
}

/** FASTA + .fai, bowtie2 and BWA prefixes, and a Bismark index, in the layout manifest.json declares. */
async function writeNgsRef(root: string) {
  const build = join(root, SPECIES, BUILD);
  await mkdir(join(build, "fasta"), { recursive: true });
  await mkdir(join(build, "bt2"), { recursive: true });
  await mkdir(join(build, "bwa"), { recursive: true });
  await mkdir(join(build, "bismark", "Bisulfite_Genome", "CT_conversion"), { recursive: true });
  const fasta = join(build, "fasta", "genome.fa");
  await writeFile(fasta, `>chrI\n${"A".repeat(400)}\n>chrII\n${"A".repeat(200)}\n>chrM\n${"A".repeat(40)}\n`, "utf8");
  await writeFile(`${fasta}.fai`, "chrI\t400\t6\t400\t401\nchrII\t200\t415\t200\t201\nchrM\t40\t624\t40\t41\n", "utf8");
  const bowtie2 = join(build, "bt2", "genome");
  await writeFile(`${bowtie2}.1.bt2`, "idx\n", "utf8");
  const bwa = join(build, "bwa", "genome");
  for (const suffix of [".amb", ".ann", ".bwt", ".pac", ".sa"]) await writeFile(bwa + suffix, "idx\n", "utf8");
  await writeFile(
    join(build, "manifest.json"),
    JSON.stringify({
      species: SPECIES,
      build: BUILD,
      files: { genome_fasta: "fasta/genome.fa" },
      indexes: {
        bowtie2: { path: "bt2/genome" },
        bwa: { path: "bwa/genome" },
        bismark: { path: "bismark" },
      },
    }),
    "utf8",
  );
  return { bowtie2, bwa };
}

async function writeCode(workDir: string, pipelineId: string, refRoot: string, task: Record<string, unknown> = {}) {
  await mkdir(join(workDir, "code"), { recursive: true });
  await writeFile(
    join(workDir, "code", "genome.json"),
    JSON.stringify({ species: SPECIES, build: BUILD, genomeBuild: BUILD, refRoot }),
    "utf8",
  );
  await writeFile(
    join(workDir, "code", "task.json"),
    JSON.stringify({ pipelineId, species: SPECIES, genomeBuild: BUILD, ...task }),
    "utf8",
  );
}

async function writeReads(workDir: string, name: string, paired: boolean) {
  const folder = join(workDir, "in");
  await mkdir(folder, { recursive: true });
  if (paired) {
    await writeFile(join(folder, `${name}_R1.fastq`), READS, "utf8");
    await writeFile(join(folder, `${name}_R2.fastq`), READS, "utf8");
  } else {
    await writeFile(join(folder, `${name}.fastq`), READS, "utf8");
  }
}

async function writeMockBin(bin: string, names: string[]) {
  await mkdir(bin, { recursive: true });
  for (const name of names) {
    const path = join(bin, name);
    await writeFile(path, MOCK_TOOLS, "utf8");
    await chmod(path, 0o755);
  }
}

/**
 * env.sh only keeps ZS_NGS_UP_BIN when that prefix carries a macs3 binary, so every mock
 * toolchain ships one even when the pipeline under test never calls MACS3.
 */
const MOCK_SET = {
  chipseq: ["macs3", "bowtie2", "samtools"],
  atac: ["macs3", "bowtie2", "samtools", "bedtools"],
  methylation: ["macs3", "bismark"],
  hic: ["macs3", "bwa", "pairtools", "cooler", "juicer_tools"],
};

const mockEnv = (bin: string, log: string): Record<string, string> => ({
  PATH: `${bin}:/usr/bin:/bin`,
  UP_TOOL_LOG: log,
  ZS_NGS_UP_BIN: bin,
});

describe("Tianhe FASTQ upstream", () => {
  it("refuses FASTQ for chipseq when the ngs_up environment is missing", async () => {
    const { root, work, cleanup } = await scratch("up-nobins");
    try {
      await writeNgsRef(root);
      await writeReads(work, "chip", true);
      await writeCode(work, "chipseq-v1", root);
      const ran = runTask(work, root, { PATH: "/usr/bin:/bin" });
      assert.notEqual(ran.status, 0);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /上游比对需要 ngs_up 环境/);
      assert.equal(existsSync(join(work, "out", "REPORT.md")), false, ran.stdout);
      assert.equal(existsSync(join(work, "out", "peaks.narrowPeak")), false);
    } finally {
      await cleanup();
    }
  });

  it("refuses chipseq input that mixes reads with a downstream peak table", async () => {
    const { root, work, cleanup } = await scratch("up-mixed");
    try {
      await writeReads(work, "chip", true);
      await writeFile(join(work, "in", "peaks.narrowPeak"), NARROW_PEAK, "utf8");
      await writeCode(work, "chipseq-v1", root);
      const ran = runTask(work, root, { PATH: "/usr/bin:/bin" });
      assert.notEqual(ran.status, 0);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /同时收到测序读段和下游表（peaks\.narrowPeak）/);
      assert.match(`${ran.stdout}\n${ran.stderr}`, /不会把上传的表当成这次比对的结果/);
      assert.equal(existsSync(join(work, "out", "REPORT.md")), false);
      assert.equal(existsSync(join(work, "out", "peaks_summary.tsv")), false);
    } finally {
      await cleanup();
    }
  });

  it("still summarizes an uploaded narrowPeak table when there are no reads", async () => {
    const { work, cleanup } = await scratch("up-table");
    try {
      await mkdir(join(work, "in"), { recursive: true });
      await writeFile(join(work, "in", "peaks.narrowPeak"), NARROW_PEAK, "utf8");
      await writeCode(work, "chipseq-v1", "/nonexistent-ref");
      const ran = runTask(work, "/nonexistent-ref", { PATH: "/usr/bin:/bin" });
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const summary = await readFile(join(work, "out", "peaks_summary.tsv"), "utf8");
      assert.match(summary, /^chrom\tstart\tend\tname\twidth\tscore\tsignal\tpvalue\tqvalue\tsummit$/m);
      assert.match(summary, /^chrI\t10\t60\tTP53_promoter\t50\t100\.0000\t/m);
      const report = await readFile(join(work, "out", "REPORT.md"), "utf8");
      assert.match(report, /本次没有比对 FASTQ/);
      assert.equal(/bowtie2/.test(report), false, report);
      assert.equal(existsSync(join(work, "out", "alignment_qc.tsv")), false);
    } finally {
      await cleanup();
    }
  });

  it("aligns, marks duplicates, filters MAPQ, and calls MACS3 on paired chipseq FASTQ", async () => {
    const { root, bin, work, log, cleanup } = await scratch("up-chip");
    try {
      const refs = await writeNgsRef(root);
      await writeMockBin(bin, MOCK_SET.chipseq);
      await writeReads(work, "chip", true);
      await writeCode(work, "chipseq-v1", root);
      const ran = runTask(work, root, mockEnv(bin, log));
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(log, "utf8");
      assert.match(trace, /^bowtie2\t-p\t4\t--very-sensitive\t-x\t/m);
      assert.ok(trace.includes(`-x\t${refs.bowtie2}\t`), trace);
      assert.match(trace, /-X\t1000\t--no-mixed\t--no-discordant\t-1\t\S*chip_R1\.fastq\t-2\t\S*chip_R2\.fastq/m);
      assert.match(trace, /^samtools\tfixmate\t-m\t-u\t-\t-$/m);
      assert.match(trace, /^samtools\tsort\t-@\t4\t-u\t-T\t\S*chip\.sorttmp\t-$/m);
      assert.match(trace, /^samtools\tmarkdup\t-r\t-@\t4\t-f\t\S*chip\.markdup\.txt\t-\t\S*chip\.dedup\.bam/m);
      assert.match(trace, /^samtools\tview\t-@\t4\t-b\t-q\t30\t-F\t0x904\t-f\t2\t-o\t\S*chip\.final\.bam\t/m);
      assert.match(trace, /^macs3\tcallpeak\t-t\t\S*chip\.final\.bam\t-f\tBAMPE\t-g\t544\t-n\tchip\t/m);
      assert.match(trace, /macs3\tcallpeak\t.*--keep-dup\tall$/m);
      assert.doesNotMatch(trace, /^macs3\tcallpeak\t[^\n]*\t-c\t/m);

      const qc = await readFile(join(work, "out", "alignment_qc.tsv"), "utf8");
      assert.match(qc, /^sample\tinput_reads\talignment_rate_pct\tduplicate_pct\tfinal_reads\trole$/m);
      assert.match(qc, /^chip\t1000\t97\.50\t12\.50\t420\ttreatment$/m);
      const stages = await readFile(join(work, "out", "stages.tsv"), "utf8");
      assert.match(stages, /^stage\ttool\tcommand$/m);
      assert.match(stages, /^align\+dedup chip\tbowtie2\+samtools markdup\t/m);
      assert.match(stages, /^filter chip\tsamtools view\t/m);
      assert.match(stages, /^callpeak\tMACS3\t/m);
      assert.match(await readFile(join(work, "out", "peaks.narrowPeak"), "utf8"), /^chrI\t10\t60\tpeak_1\t/m);
      assert.ok(existsSync(join(work, "out", "logs", "chip.bowtie2.log")));
    } finally {
      await cleanup();
    }
  });

  it("needs metadata for atac, drops chrM, calls MACS3 per sample, and counts merged peaks", async () => {
    const { root, bin, work, log, cleanup } = await scratch("up-atac");
    try {
      await writeNgsRef(root);
      await writeMockBin(bin, MOCK_SET.atac);
      for (const name of ["ko1", "ko2", "wt1", "wt2"]) await writeReads(work, name, true);
      await writeCode(work, "atac-bulk-v1", root);

      const refused = runTask(work, root, mockEnv(bin, log));
      assert.notEqual(refused.status, 0);
      assert.match(`${refused.stdout}\n${refused.stderr}`, /atac-bulk-v1 需要 metadata\.tsv/);
      assert.equal(existsSync(join(work, "out", "REPORT.md")), false);
      assert.equal(existsSync(log), false, "no tool may run before the metadata check");

      await writeFile(join(work, "in", "metadata.tsv"), METADATA, "utf8");
      const ran = runTask(work, root, mockEnv(bin, log));
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(log, "utf8");
      assert.match(trace, /^bowtie2\t-p\t4\t--very-sensitive\t-x\t\S*\t-X\t2000\t--no-mixed\t--no-discordant/m);

      const views = trace.split("\n").filter((line) => line.startsWith("samtools\tview\t") && line.includes("\t-L\t"));
      assert.equal(views.length, 4, trace);
      const cells = views[0].split("\t");
      const keep = await readFile(cells[cells.indexOf("-L") + 1], "utf8");
      assert.match(keep, /^chrI\t0\t400$/m);
      assert.match(keep, /^chrII\t0\t200$/m);
      assert.equal(/chrM/.test(keep), false, keep);

      const calls = trace.split("\n").filter((line) => line.startsWith("macs3\tcallpeak\t"));
      assert.equal(calls.length, 4, trace);
      for (const name of ["ko1", "ko2", "wt1", "wt2"]) assert.ok(trace.includes(`-n\t${name}\t`), `${name}\n${trace}`);
      assert.match(trace, /^bedtools\tmerge\t-i\t-$/m);
      assert.match(trace, /^bedtools\tmulticov\t-q\t30\t-bams\t/m);

      const counts = await readFile(join(work, "out", "accessibility_counts.tsv"), "utf8");
      assert.match(counts, /^peak\tko1\tko2\twt1\twt2$/m);
      assert.match(counts, /^chrI:10-60\t70\t80\t90\t100$/m);
      assert.match(counts, /^chrI:200-260\t71\t81\t91\t101$/m);
      const cpm = await readFile(join(work, "out", "accessibility.tsv"), "utf8");
      assert.match(cpm, /^peak\tko1\tko2\twt1\twt2$/m);
      assert.match(cpm, /^chrI:10-60\t[\d.]+\t[\d.]+\t[\d.]+\t[\d.]+$/m);
      const deg = await readFile(join(work, "out", "accessibility_deg.tsv"), "utf8");
      assert.match(deg, /^id\tko\twt\tstatistic\tpvalue\tpadj$/m);
      const qc = await readFile(join(work, "out", "alignment_qc.tsv"), "utf8");
      assert.match(qc, /^sample\tinput_reads\talignment_rate_pct\tduplicate_pct\tfinal_reads\tpeaks$/m);
      assert.match(qc, /^ko1\t1000\t97\.50\t12\.50\t420\t2$/m);
    } finally {
      await cleanup();
    }
  });

  it("runs Bismark dedup for wgbs but not rrbs, and keeps only CpGs covered in every sample", async () => {
    const { root, bin, work, log, cleanup } = await scratch("up-meth");
    const rrbsWork = await mkdtemp(join(tmpdir(), "up-meth-rrbs-work-"));
    const rrbsLog = join(rrbsWork, "tools.log");
    try {
      await writeNgsRef(root);
      await writeMockBin(bin, MOCK_SET.methylation);
      for (const name of ["ko1", "ko2", "wt1", "wt2"]) {
        await writeReads(work, name, true);
        await writeReads(rrbsWork, name, true);
      }
      await writeFile(join(work, "in", "metadata.tsv"), METADATA, "utf8");
      await writeFile(join(rrbsWork, "in", "metadata.tsv"), METADATA, "utf8");
      await writeCode(work, "methylation-v1", root);
      await writeCode(rrbsWork, "methylation-v1", root, { library: "rrbs" });

      const ran = runTask(work, root, mockEnv(bin, log));
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(log, "utf8");
      assert.match(trace, /^bismark\talign\t--genome\t\S*\t--path_to_bowtie2\t\S*\t--samtools_path\t\S*\t--multicore\t1\t-o\t/m);
      assert.match(trace, /-1\t\S*wt1_R1\.fastq\t-2\t\S*wt1_R2\.fastq$/m);
      assert.match(trace, /^bismark\tdedup\t-p\t--bam\t--output_dir\t/m);
      assert.match(trace, /^bismark\textract\t-p\t--no_overlap\t--bedGraph\t--gzip\t--parallel\t1\t-o\t\S*\t--samtools_path\t/m);

      const qc = await readFile(join(work, "out", "methylation_qc.tsv"), "utf8");
      assert.match(qc, /^sample\tlibrary\treads\tmapping_efficiency_pct\tdedup_removed_pct\tcpg_covered$/m);
      // cpg_covered is each sample's own covered-CpG count: wt1 also covers chrI:39-44,
      // which the beta matrix drops because no other sample reaches min coverage there.
      assert.match(qc, /^wt1\twgbs\t1000\t88\.5\t12\.0\t2$/m);
      assert.match(qc, /^wt2\twgbs\t1000\t88\.5\t12\.0\t1$/m);
      const beta = (await readFile(join(work, "out", "beta.tsv"), "utf8")).trim().split("\n");
      assert.equal(beta.length, 2, beta.join("\n"));
      assert.equal(beta[0], "cpg\tko1\tko2\twt1\twt2");
      assert.match(beta[1], /^chrI:4-10\t0\.9000\t0\.1000\t0\.4000\t0\.5000$/);
      // chrI:39-44 is covered in wt1 only, and chrI:19-24 is below the default min coverage of 5.
      assert.equal(beta.join("\n").includes("chrI:39-44"), false, beta.join("\n"));
      assert.equal(beta.join("\n").includes("chrI:19-24"), false, beta.join("\n"));
      assert.match(await readFile(join(work, "out", "cpg_diff.tsv"), "utf8"), /^id\tko\twt\t/m);

      const rerun = runTask(rrbsWork, root, mockEnv(bin, rrbsLog));
      assert.equal(rerun.status, 0, `${rerun.stdout}\n${rerun.stderr}`);
      const rrbsTrace = await readFile(rrbsLog, "utf8");
      assert.match(rrbsTrace, /^bismark\talign\t/m);
      assert.equal(/^bismark\tdedup\t/m.test(rrbsTrace), false, rrbsTrace);
      assert.match(rrbsTrace, /^bismark\textract\t-p\t--no_overlap\t--bedGraph\t--gzip\t/m);
      const rrbsQc = await readFile(join(rrbsWork, "out", "methylation_qc.tsv"), "utf8");
      assert.match(rrbsQc, /^wt2\trrbs\t1000\t88\.5\t\t1$/m);
      assert.match(await readFile(join(rrbsWork, "out", "beta.tsv"), "utf8"), /^chrI:4-10\t/m);
    } finally {
      await cleanup();
      await rm(rrbsWork, { recursive: true, force: true });
    }
  });

  it("refuses single-end Hi-C and hands juicer_tools pre exactly one header line", async () => {
    const { root, bin, work, log, cleanup } = await scratch("up-hic");
    const paired = await mkdtemp(join(tmpdir(), "up-hic-paired-work-"));
    const pairedLog = join(paired, "tools.log");
    try {
      const refs = await writeNgsRef(root);
      await writeMockBin(bin, MOCK_SET.hic);
      await writeReads(work, "s1", false);
      await writeCode(work, "hic-v1", root);

      const refused = runTask(work, root, mockEnv(bin, log));
      assert.notEqual(refused.status, 0);
      assert.match(`${refused.stdout}\n${refused.stderr}`, /需要双端 FASTQ/);
      assert.equal(existsSync(join(work, "out", "REPORT.md")), false);

      for (const name of ["s1", "s2"]) await writeReads(paired, name, true);
      await writeCode(paired, "hic-v1", root);
      const ran = runTask(paired, root, mockEnv(bin, pairedLog));
      assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
      const trace = await readFile(pairedLog, "utf8");
      assert.match(trace, /^bwa\tmem\t-SP5M\t-t\t4\t/m);
      assert.ok(trace.includes(`\t${refs.bwa}\t`), trace);
      assert.match(trace, /^pairtools\tparse\t--min-mapq\t30\t--walks-policy\t5unique\t/m);
      assert.match(trace, /^pairtools\tsort\t--nproc\t4\t--tmpdir\t/m);
      assert.match(trace, /^pairtools\tdedup\t.*-o\t\S*s1\.pairs\.gz$/m);
      assert.match(trace, /^cooler\tcload\tpairs\t-c1\t2\t-p1\t3\t-c2\t4\t-p2\t5\t\S*chrom\.sizes:1000000\t/m);

      const pre = trace.split("\n").find((line) => line.startsWith("juicer_tools\tpre\t"));
      assert.ok(pre, trace);
      const preArgs = pre!.split("\t");
      assert.deepEqual(preArgs.slice(0, 4), ["juicer_tools", "pre", "-r", "1000000"]);
      assert.equal(await readFile(preArgs[6], "utf8"), "chrI\t400\nchrII\t200\nchrM\t40\n");
      // Juicer Tools reads the input format from the first line, so every later '#' line
      // would be parsed as a contact and crash it.
      const headings = gunzipSync(await readFile(preArgs[4]))
        .toString("utf8")
        .split("\n")
        .filter((line) => line.startsWith("#"));
      assert.equal(headings.length, 1, headings.join("\n"));
      assert.match(headings[0], /^#columns:/);
      assert.ok(existsSync(join(paired, "out", "s1.cool")));
      assert.ok(existsSync(join(paired, "out", "s1.hic")));

      const qc = await readFile(join(paired, "out", "hic_qc.tsv"), "utf8");
      assert.match(qc, /^sample\ttotal\ttotal_mapped\ttotal_dups\ttotal_nodups\tcis\ttrans\tcis_fraction$/m);
      assert.match(qc, /^s1\t100\t80\t10\t70\t60\t10\t0\.8571$/m);
      const contacts = await readFile(join(paired, "out", "contacts.tsv"), "utf8");
      assert.match(contacts, /^bin_pair\ts1\ts2$/m);
      assert.match(contacts, /^chrI:0-1000000\|chrI:0-1000000\t1000000\.0000\t1000000\.0000$/m);
      // cis-only by default: the chrI/chrII pixel must not reach the matrix.
      assert.equal(contacts.includes("chrII"), false, contacts);
    } finally {
      await cleanup();
      await rm(paired, { recursive: true, force: true });
    }
  });
});
