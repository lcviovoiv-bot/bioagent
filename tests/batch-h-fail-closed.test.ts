import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formalUseOfSku } from "../src/lib/pipelines/formal-use";
import { getPipeline, pipelineRuntimePin } from "../src/lib/pipelines/catalog";
import { heavyInProcessRefusal } from "../src/lib/pipelines/real/budget";
import { stageServerRunnerDemo } from "../src/lib/pipelines/real/demo";
import { executeRealRunner } from "../src/lib/pipelines/real/framework";
import { isHeavyTianheRunner, isLightInProcessRunner } from "../src/lib/pipelines/real/ids";
import { RunnerUserError } from "../src/lib/pipelines/real/types";
import { tianheRunTaskScript } from "../src/lib/genomes/reference";

async function runDemo(id: string, params: Record<string, unknown> = {}) {
  const workDir = await mkdtemp(join(tmpdir(), `batchh-${id}-`));
  assert.equal(await stageServerRunnerDemo(id, join(workDir, "in")), true, id);
  await executeRealRunner({ pipelineId: id, workDir, params });
  const out = (name: string) => readFile(join(workDir, "out", name), "utf8");
  return { workDir, out };
}

describe("batch H fail-closed runners", () => {
  it("puts longread and gwas on Tianhe and keeps heritability and protocols local", () => {
    for (const id of ["longread-v1", "gwas-v1"]) {
      assert.equal(isHeavyTianheRunner(id), true, id);
      assert.equal(formalUseOfSku(id), "ready", id);
      assert.equal(getPipeline(id).requiresTianhe, "tianhe", id);
      assert.equal(pipelineRuntimePin(getPipeline(id)).queue, "ft_test", id);
      assert.equal(pipelineRuntimePin(getPipeline(id)).script, tianheRunTaskScript(), id);
      assert.match(heavyInProcessRefusal(id, { NODE_ENV: "production" }) || "", /1\.9 GB/, id);
    }
    for (const id of ["heritability-v1", "protocols-lookup-v1"]) {
      assert.equal(isLightInProcessRunner(id), true, id);
      assert.equal(isHeavyTianheRunner(id), false, id);
      assert.equal(getPipeline(id).requiresTianhe, "local", id);
      assert.equal(formalUseOfSku(id), "ready", id);
      assert.equal(heavyInProcessRefusal(id, { NODE_ENV: "production" }), null, id);
    }
  });

  it("summarizes a PAF, a GWAS table, an LD regression, and an offline protocol", async () => {
    const longread = await runDemo("longread-v1");
    const alignments = await longread.out("alignment_summary.tsv");
    assert.match(alignments, /readA/);
    assert.match(alignments, /0\.9600/);
    assert.match(await longread.out("alignment_totals.tsv"), /^2\t1\t30\.0000\t0\.9600/m);
    assert.match(await longread.out("REPORT.md"), /Flye|组装/);
    await rm(longread.workDir, { recursive: true, force: true });

    const gwas = await runDemo("gwas-v1");
    const hits = await gwas.out("hits.tsv");
    assert.match(hits, /rs1/);
    assert.match(hits, /rs3/);
    assert.doesNotMatch(hits, /rs2/);
    assert.match(await gwas.out("gwas_qc.tsv"), /^3\t2\t54\.9527\t/m);
    assert.match(await gwas.out("REPORT.md"), /PLINK|调用器|summary/);
    await rm(gwas.workDir, { recursive: true, force: true });

    const h2 = await runDemo("heritability-v1");
    assert.match(await h2.out("h2.tsv"), /^0\.4000\t1\.0000\t100\.0000\t4\t1000\t4/m);
    assert.match(await h2.out("REPORT.md"), /ldsc|1000 Genomes/);
    await rm(h2.workDir, { recursive: true, force: true });

    const protocols = await runDemo("protocols-lookup-v1");
    assert.match(await protocols.out("protocols.tsv"), /P001/);
    assert.doesNotMatch(await protocols.out("protocols.tsv"), /P002/);
    assert.match(await protocols.out("REPORT.md"), /离线|抓取/);
    await rm(protocols.workDir, { recursive: true, force: true });
  });

  it("refuses assembly, genotype callers, missing LD scores, and a crawl", async () => {
    const fastq = await mkdtemp(join(tmpdir(), "batchh-fastq-"));
    await mkdir(join(fastq, "in"), { recursive: true });
    await writeFile(join(fastq, "in", "reads.fastq"), "@r\nACGT\n+\nFFFF\n");
    await writeFile(join(fastq, "in", "alignments.paf"), await readFile(join(process.cwd(), "data/demo/skus/longread-v1/alignments.paf")));
    await assert.rejects(() => executeRealRunner({ pipelineId: "longread-v1", workDir: fastq }), /组装/);
    await rm(fastq, { recursive: true, force: true });

    const assembled = await mkdtemp(join(tmpdir(), "batchh-flye-"));
    await stageServerRunnerDemo("longread-v1", join(assembled, "in"));
    await assert.rejects(() => executeRealRunner({ pipelineId: "longread-v1", workDir: assembled, params: { method: "hifiasm" } }), /hifiasm/);
    await rm(assembled, { recursive: true, force: true });

    const genotypes = await mkdtemp(join(tmpdir(), "batchh-vcf-"));
    await mkdir(join(genotypes, "in"), { recursive: true });
    await writeFile(join(genotypes, "in", "calls.vcf"), "##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\n");
    await writeFile(join(genotypes, "in", "sumstats.tsv"), await readFile(join(process.cwd(), "data/demo/skus/gwas-v1/sumstats.tsv")));
    await assert.rejects(() => executeRealRunner({ pipelineId: "gwas-v1", workDir: genotypes }), /summary statistics|PLINK|VCF/);
    await rm(genotypes, { recursive: true, force: true });

    const plink = await mkdtemp(join(tmpdir(), "batchh-plink-"));
    await stageServerRunnerDemo("gwas-v1", join(plink, "in"));
    await assert.rejects(() => executeRealRunner({ pipelineId: "gwas-v1", workDir: plink, params: { tool: "regenie" } }), /REGENIE/);
    await rm(plink, { recursive: true, force: true });

    const noLd = await mkdtemp(join(tmpdir(), "batchh-nold-"));
    await mkdir(join(noLd, "in"), { recursive: true });
    await writeFile(join(noLd, "in", "sumstats.tsv"), await readFile(join(process.cwd(), "data/demo/skus/heritability-v1/sumstats.tsv")));
    await assert.rejects(() => executeRealRunner({ pipelineId: "heritability-v1", workDir: noLd }), /LD score|不会下载/);
    await assert.equal(await readFile(join(noLd, "out", "h2.tsv"), "utf8").catch(() => ""), "");
    await rm(noLd, { recursive: true, force: true });

    const crawl = await mkdtemp(join(tmpdir(), "batchh-crawl-"));
    await mkdir(join(crawl, "in"), { recursive: true });
    await writeFile(join(crawl, "in", "query.txt"), "https://protocols.io/view/gibson\n");
    await assert.rejects(() => executeRealRunner({ pipelineId: "protocols-lookup-v1", workDir: crawl }), /抓取|离线索引/);
    await rm(crawl, { recursive: true, force: true });

    const miss = await mkdtemp(join(tmpdir(), "batchh-miss-"));
    await mkdir(join(miss, "in"), { recursive: true });
    await writeFile(join(miss, "in", "query.txt"), "unpublished base editor\n");
    await assert.rejects(() => executeRealRunner({ pipelineId: "protocols-lookup-v1", workDir: miss }), /没有命中/);
    await rm(miss, { recursive: true, force: true });
  });

  it("summarizes an SV table and a BAM without calling variants", async () => {
    const svDir = await mkdtemp(join(tmpdir(), "batchh-sv-"));
    await mkdir(join(svDir, "in"), { recursive: true });
    await writeFile(
      join(svDir, "in", "sv.tsv"),
      "chrom\tstart\tend\tsvtype\tsize\nchr1\t1000\t5000\tDEL\t4000\nchr1\t8000\t8200\tINS\t200\n",
    );
    await executeRealRunner({ pipelineId: "longread-v1", workDir: svDir });
    const sv = await readFile(join(svDir, "out", "sv_summary.tsv"), "utf8");
    assert.match(sv, /DEL\t1\t4000\.0/);
    assert.match(sv, /INS\t1\t200\.0/);
    await rm(svDir, { recursive: true, force: true });

    const bamDir = await mkdtemp(join(tmpdir(), "batchh-bam-"));
    await mkdir(join(bamDir, "in"), { recursive: true });
    const generated = spawnSync("python3", ["-c", BAM_PY, join(bamDir, "in", "sample.bam")], { encoding: "utf8" });
    assert.equal(generated.status, 0, generated.stderr);
    await executeRealRunner({ pipelineId: "longread-v1", workDir: bamDir });
    const summary = await readFile(join(bamDir, "out", "alignment_summary.tsv"), "utf8");
    assert.match(summary, /bam\treadMapped/);
    assert.match(summary, /bam\treadUnmapped/);
    assert.match(await readFile(join(bamDir, "out", "alignment_totals.tsv"), "utf8"), /^2\t1\t30\.0000\tNA/m);
    const py = spawnSync(
      "python3",
      [join(process.cwd(), "pipelines/tianhe/analysis.py"), "--data-dir", bamDir, "--pipeline", "longread-v1"],
      { encoding: "utf8" },
    );
    assert.equal(py.status, 0, py.stderr);
    assert.match(await readFile(join(bamDir, "out", "alignment_summary.tsv"), "utf8"), /readMapped/);
    await rm(bamDir, { recursive: true, force: true });
  });

  it("refuses heritability and protocol lookup on an empty Tianhe scratch", () => {
    const workDir = spawnSync("mktemp", ["-d"], { encoding: "utf8" }).stdout.trim();
    try {
      for (const id of ["heritability-v1", "protocols-lookup-v1"]) {
        const ran = spawnSync("python3", [join(process.cwd(), "pipelines/tianhe/analysis.py"), "--data-dir", workDir, "--pipeline", id], {
          encoding: "utf8",
        });
        assert.notEqual(ran.status, 0, id);
        assert.match(`${ran.stdout}\n${ran.stderr}`, /需要|索引|LD/, id);
        assert.doesNotMatch(`${ran.stdout}\n${ran.stderr}`, /没有天河分析脚本|即将上线|占位结果/, id);
      }
      const blocked = spawnSync(
        "python3",
        [join(process.cwd(), "pipelines/tianhe/analysis.py"), "--data-dir", workDir, "--pipeline", "longread-v1"],
        { encoding: "utf8", env: { ...process.env, ZS_METHOD: "flye" } },
      );
      assert.notEqual(blocked.status, 0);
      assert.match(`${blocked.stdout}\n${blocked.stderr}`, /flye/);
    } finally {
      spawnSync("rm", ["-rf", workDir]);
    }
  });
});

const BAM_PY = String.raw`
import struct, sys, zlib
from pathlib import Path

def bgzf(payload: bytes) -> bytes:
    compressor = zlib.compressobj(6, zlib.DEFLATED, -15)
    cdata = compressor.compress(payload) + compressor.flush()
    xlen = 6
    bsize = (18 + len(cdata) + 8) - 1
    header = bytes([0x1F, 0x8B, 0x08, 0x04, 0, 0, 0, 0, 0, 0xFF]) + struct.pack("<H", xlen) + b"BC" + struct.pack("<HH", 2, bsize)
    return header + cdata + struct.pack("<II", zlib.crc32(payload) & 0xFFFFFFFF, len(payload) & 0xFFFFFFFF)

def record(qname: str, flag: int, ref_id: int, mapq: int, l_seq: int) -> bytes:
    name = qname.encode() + b"\x00"
    l_name = len(name)
    bin_mq_nl = (mapq & 0xFF) << 8 | (l_name & 0xFF)
    flag_nc = (flag << 16) | 1
    core = struct.pack("<iiIIiiii", ref_id, 0, bin_mq_nl, flag_nc, l_seq, -1, -1, 0)
    cigar = struct.pack("<I", l_seq << 4)
    body = core + name + cigar + bytes((l_seq + 1) // 2) + bytes([30]) * l_seq
    return struct.pack("<i", len(body)) + body

text = b"@HD\tVN:1.6\tSO:unsorted\n@SQ\tSN:chr1\tLN:1000\n"
header = b"BAM\x01" + struct.pack("<i", len(text)) + text + struct.pack("<i", 1)
name = b"chr1\x00"
header += struct.pack("<i", len(name)) + name + struct.pack("<i", 1000)
payload = header + record("readMapped", 0, 0, 60, 8) + record("readUnmapped", 4, -1, 0, 8)
Path(sys.argv[1]).write_bytes(bgzf(payload))
`;
