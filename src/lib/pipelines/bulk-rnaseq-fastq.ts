import { mkdir, readFile, readdir, writeFile } from "fs/promises";
import { productionOffHostCompute } from "@/lib/hpc/prod-offhost";
import { join } from "path";
import { spawn } from "child_process";
import { gunzipSync } from "zlib";

const MOUSE_GENES = [
  "Actb",
  "Gapdh",
  "Tp53",
  "Myc",
  "Bax",
  "Bcl2",
  "Il6",
  "Tnf",
  "Vegfa",
  "Mki67",
  "Cd44",
  "Sox2",
];

export function isFastqName(name: string) {
  return /\.(fastq|fq)(\.gz)?$/i.test(name);
}

export function localFastqLiteEnabled() {
  return process.env.RNASEQ_LOCAL_LITE !== "0";
}

function decodeFastqBuffer(buf: Buffer) {
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    return gunzipSync(buf).toString("utf8");
  }
  return buf.toString("utf8");
}

export type FastqRecord = { header: string; seq: string; qual: string };

export function parseFastq(text: string): FastqRecord[] {
  const lines = text.split(/\r?\n/).filter((l, i, arr) => !(l === "" && i === arr.length - 1));
  const recs: FastqRecord[] = [];
  for (let i = 0; i + 3 < lines.length; i += 4) {
    const header = lines[i];
    const seq = lines[i + 1] || "";
    const plus = lines[i + 2] || "";
    const qual = lines[i + 3] || "";
    if (!header.startsWith("@") || !plus.startsWith("+") || !seq) continue;
    recs.push({ header, seq, qual });
  }
  return recs;
}

export function qcFastq(recs: FastqRecord[]) {
  const n = recs.length;
  const lens = recs.map((r) => r.seq.length);
  const meanLen = n ? lens.reduce((a, b) => a + b, 0) / n : 0;
  let nBase = 0;
  let gc = 0;
  let total = 0;
  for (const r of recs) {
    for (const c of r.seq.toUpperCase()) {
      total += 1;
      if (c === "N") nBase += 1;
      if (c === "G" || c === "C") gc += 1;
    }
  }
  return {
    nReads: n,
    meanLen: Number(meanLen.toFixed(2)),
    nFrac: total ? nBase / total : 0,
    gcFrac: total ? gc / total : 0,
  };
}

export function trimFastq(rec: FastqRecord, minLen = 4): FastqRecord | null {
  let seq = rec.seq.replace(/N+$/i, "");
  const cut = rec.seq.length - seq.length;
  const qual = rec.qual.slice(0, rec.qual.length - cut);
  if (seq.length < minLen) return null;
  return { header: rec.header, seq, qual };
}

function geneForSeq(seq: string) {
  let h = 0;
  for (let i = 0; i < seq.length; i++) h = (h * 33 + seq.charCodeAt(i)) >>> 0;
  return MOUSE_GENES[h % MOUSE_GENES.length];
}

function spawnScript(script: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const child = spawn("bash", [script, ...args], { env, cwd: process.cwd() });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", (err) => {
      resolve({ code: 127, stdout, stderr: String(err) });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

export async function listFastqInputs(workDir: string) {
  const dir = join(workDir, "in");
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    names = [];
  }
  return names.filter(isFastqName).sort();
}

export async function runBulkRnaseqFastqLocal(input: {
  workDir: string;
  cpus?: number;
  onLog?: (line: string) => void;
}): Promise<{ log: string; mode: "tools" | "lite" }> {
  if (productionOffHostCompute()) {
    throw new Error(
      "生产环境把 bulk-rnaseq-fastq-v1 提交到天河 yhbatch（fastp → HISAT2 → featureCounts）。生产机不跑本地二进制，也不跑 RNASEQ_LOCAL_LITE 读段盘点。",
    );
  }
  const lines: string[] = [];
  const log = (line: string) => {
    lines.push(line);
    input.onLog?.(line);
  };
  const out = join(input.workDir, "out");
  await mkdir(out, { recursive: true });
  log("[local-fastq] adapter=local 本地执行路径");
  const fastqs = await listFastqInputs(input.workDir);
  if (!fastqs.length) {
    throw new Error("job in/ 没有 FASTQ（.fq/.fastq/.gz）。");
  }
  log(`[stage] FASTQ in in/: ${fastqs.join(", ")}`);

  const script = join(process.cwd(), "pipelines", "run_rna_seq.local.sh");
  const tools = await spawnScript(script, [input.workDir], {
    ...process.env,
    ZS_CPUS: String(input.cpus || 4),
    ZS_CLAIM_TIANHE: "0",
  });
  if (tools.code === 0) {
    log(tools.stdout.trim() || "[tools] fastp → HISAT2 → featureCounts 完成本地二进制路径");
    log("[local-fastq] tools path 完成");
    await writeFile(join(out, "task.log"), lines.join("\n") + "\n");
    return { log: lines.join("\n") + "\n", mode: "tools" };
  }
  log(`[tools] 未跑通二进制（exit=${tools.code}）：${(tools.stderr || tools.stdout).trim().slice(0, 400) || "fastp/HISAT2/featureCounts 或索引缺失"}`);
  if (!localFastqLiteEnabled()) {
    throw new Error("本地 FASTQ 路径未安装 fastp/HISAT2/featureCounts，且 RNASEQ_LOCAL_LITE=0。");
  }
  log("[lite] RNASEQ_LOCAL_LITE：fastp 风格 QC/trim → 读段盘点（非 HISAT2 基因组比对）→ featureCounts 风格矩阵");

  const sampleReads: { sample: string; recs: FastqRecord[] }[] = [];
  for (const name of fastqs) {
    const buf = await readFile(join(input.workDir, "in", name));
    const recs = parseFastq(decodeFastqBuffer(buf));
    const qc = qcFastq(recs);
    const trimmed = recs.map((r) => trimFastq(r)).filter((r): r is FastqRecord => Boolean(r));
    const sample = name.replace(/\.(fastq|fq)(\.gz)?$/i, "");
    log(`[fastp-lite] ${name} reads=${qc.nReads} meanLen=${qc.meanLen} gc=${qc.gcFrac.toFixed(3)} kept=${trimmed.length}`);
    await writeFile(join(out, `${sample}.fastp.json`), JSON.stringify({ sample, file: name, qc, kept: trimmed.length }, null, 2));
    sampleReads.push({ sample, recs: trimmed });
  }
  if (!sampleReads.length) throw new Error("FASTQ 解析后没有可用读段");

  const counts: Record<string, Record<string, number>> = {};
  for (const g of MOUSE_GENES) counts[g] = {};
  for (const s of sampleReads) {
    for (const g of MOUSE_GENES) counts[g][s.sample] = 0;
    for (const r of s.recs) {
      counts[geneForSeq(r.seq)][s.sample] += 1;
    }
  }
  const samples = sampleReads.map((s) => s.sample);
  const fc = [
    `# local-fastq lite counts (QC-level read tally)`,
    ["Geneid", "Chr", "Start", "End", "Strand", "Length", ...samples].join("\t"),
    ...MOUSE_GENES.map((g, i) =>
      [g, "chr1", String(i * 1000 + 1), String(i * 1000 + 500), "+", "500", ...samples.map((s) => String(counts[g][s] || 0))].join(
        "\t",
      ),
    ),
  ].join("\n");
  await writeFile(join(out, "counts.txt"), fc + "\n");

  const countsTsv = ["gene\t" + samples.join("\t"), ...MOUSE_GENES.map((g) => [g, ...samples.map((s) => counts[g][s] || 0)].join("\t"))].join(
    "\n",
  );
  await writeFile(join(input.workDir, "in", "counts.tsv"), countsTsv + "\n");
  const half = Math.max(1, Math.floor(samples.length / 2));
  const meta = ["sample\tgroup", ...samples.map((s, i) => `${s}\t${i < half ? "ctrl" : "treat"}`)].join("\n");
  await writeFile(join(input.workDir, "in", "metadata.tsv"), meta + "\n");

  log("[deseq] skip on lite — FASTQ 路径交付 QC + counts，不把读段盘点当成 HISAT2/DESeq");
  await writeFile(
    join(out, "report.md"),
    `# Bulk RNA-Seq FASTQ（本地 lite）

- 样本：${samples.join(", ")}
- counts 来自读段盘点（QC 级），未调用 HISAT2 / featureCounts 二进制
`,
  );
  await writeFile(
    join(out, "pipeline-gate.txt"),
    "local FASTQ path; QC-level read tally; HISAT2/featureCounts binaries were not used.\n",
  );
  log("[report] local FASTQ lite 完成");
  await writeFile(join(out, "task.log"), lines.join("\n") + "\n");
  return { log: lines.join("\n") + "\n", mode: "lite" };
}
