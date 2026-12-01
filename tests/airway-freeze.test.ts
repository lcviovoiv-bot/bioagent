import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AIRWAY_LOCK,
  AIRWAY_LEGACY_FREEZE_V1,
  AIRWAY_MAX_INPUT_BYTES,
  AIRWAY_RELEASE,
  AIRWAY_SAMPLES,
  AIRWAY_THRESHOLDS,
  airwayAcceptanceCriteria,
  airwayInputAvailability,
  airwayLockSummary,
  freezeAirwayInput,
  validateAirwayCounts,
  validateAirwayMetadata,
} from "../src/lib/agent/airway-freeze";

// ---- 临时目录登记表（修 /tmp 泄漏）-------------------------------------------
// 背景（真实事故）：本文件原先有 11 处 `mkdtempSync(join(tmpdir(), ...))`，全程不删。
// CI runner 的 /tmp 因此堆了 7700 项 / 2.2 GB 的 airway-* 假数据，并被产线模型当成
// "可用数据"读到。这里把所有临时目录集中登记，文件跑完统一清理。
//
// 关键点：目录在**创建的那一刻**就进登记表，所以即使某个用例随后 `t.skip()` 提前
// return（symlink/hardlink 在部分平台/文件系统不可用），该目录依然会被清理 ——
// 不需要在每个用例体外面再套一层 try/finally。
const TEMP_DIRS: string[] = [];

/** 建一个 airway 专用临时目录，并登记以便测试结束后删除。 */
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

after(() => {
  for (const dir of TEMP_DIRS) {
    // recursive: "airway-nonreg-" 里塞了一个同名目录；force: 已不存在的直接跳过。
    rmSync(dir, { recursive: true, force: true });
  }
  TEMP_DIRS.length = 0;
});

// 结构合法的小样例 —— 非真实 airway 数据，仅用于校验结构/冻结逻辑。
const VALID_METADATA = [
  "sample,group,celltype,geo_id",
  "SRR1039508,control,N61311,GSM1275862",
  "SRR1039509,treated,N61311,GSM1275863",
  "SRR1039512,control,N052611,GSM1275866",
  "SRR1039513,treated,N052611,GSM1275867",
  "SRR1039516,control,N080611,GSM1275870",
  "SRR1039517,treated,N080611,GSM1275871",
  "SRR1039520,control,N061011,GSM1275874",
  "SRR1039521,treated,N061011,GSM1275875",
].join("\n");

const VALID_COUNTS = [
  "gene,SRR1039508,SRR1039509,SRR1039512,SRR1039513,SRR1039516,SRR1039517,SRR1039520,SRR1039521",
  "ENSG00000000003,100,120,110,90,130,140,150,160",
  "ENSG00000000419,80,90,100,85,95,105,110,115",
].join("\n");

const COUNTS_HEADER = VALID_COUNTS.split("\n")[0];
const FULL_COUNTS = [COUNTS_HEADER, ...Array.from({ length: AIRWAY_LOCK.nGenes }, (_, i) =>
  `ENSG${String(i + 1).padStart(11, "0")},1,2,3,4,5,6,7,8`,
)].join("\n");

describe("airway input lock", () => {
  it("locks the 8 samples as 4 paired cell lines", () => {
    assert.equal(AIRWAY_SAMPLES.length, 8);
    const cells = new Set(AIRWAY_SAMPLES.map((s) => s.cell));
    assert.equal(cells.size, 4);
    for (const cell of cells) {
      const pair = AIRWAY_SAMPLES.filter((s) => s.cell === cell);
      assert.equal(pair.length, 2);
      assert.deepEqual(new Set(pair.map((s) => s.dex)), new Set(["trt", "untrt"]));
    }
  });

  it("locks the paired design formula and thresholds", () => {
    assert.equal(AIRWAY_LOCK.formula, "~ cell + dex");
    assert.equal(AIRWAY_LOCK.referenceLevel, "untrt");
    assert.equal(AIRWAY_LOCK.nGenes, 63677);
    assert.equal(AIRWAY_LOCK.license, "LGPL");
    assert.equal(AIRWAY_RELEASE.packageVersion, "1.30.0");
    assert.equal(AIRWAY_RELEASE.bioconductorVersion, "3.22");
    assert.equal(AIRWAY_RELEASE.rdataSha256, "98d05e82867ae4bed92295eb8863ab6c1aa694876f2b29b455c30a559f801cd0");
    assert.equal(AIRWAY_LEGACY_FREEZE_V1.nGenes, 64102);
    assert.equal(AIRWAY_LEGACY_FREEZE_V1.status, "superseded_unverified");
    assert.equal(AIRWAY_THRESHOLDS.padjMax, 0.05);
    assert.equal(AIRWAY_THRESHOLDS.log2fcMinAbs, 1);
  });

  it("keeps the byte cap far above the locked dataset size yet finite", () => {
    // 63677 基因 x 8 样本的真实矩阵约数 MB；上限 256 MiB 远高于它但仍是有界上限。
    assert.ok(AIRWAY_MAX_INPUT_BYTES > AIRWAY_LOCK.nGenes * AIRWAY_SAMPLES.length * 16);
    assert.equal(AIRWAY_MAX_INPUT_BYTES, 256 * 1024 * 1024);
  });

  it("does not force significance or PCA separation in acceptance criteria", () => {
    const criteria = airwayAcceptanceCriteria().join(" ");
    assert.doesNotMatch(criteria, /必须.*显著|必须.*差异|PCA.*(分离|分开)/);
    assert.match(criteria, /padj < 0.05/);
    assert.match(criteria, /配对设计 ~ cell \+ dex/);
    assert.match(airwayLockSummary(), /8 样本/);
    assert.match(airwayLockSummary(), /配对/);
  });
});

describe("airway input availability", () => {
  it("reports blocked and names legal sources when no input is located", () => {
    const prev = process.env.AIRWAY_INPUT_DIR;
    delete process.env.AIRWAY_INPUT_DIR;
    try {
      const out = airwayInputAvailability();
      assert.equal(out.kind, "blocked");
      assert.equal(out.reason, "not_located");
      assert.match(out.detail, /Bioconductor/);
      assert.match(out.detail, /不得凭空造/);
    } finally {
      if (prev === undefined) delete process.env.AIRWAY_INPUT_DIR;
      else process.env.AIRWAY_INPUT_DIR = prev;
    }
  });

  it("reports missing_counts / missing_metadata distinctly", () => {
    const dir = tempDir("airway-input-");
    const prev = process.env.AIRWAY_INPUT_DIR;
    process.env.AIRWAY_INPUT_DIR = dir;
    try {
      const empty = airwayInputAvailability();
      assert.equal(empty.kind, "blocked");
      assert.equal(empty.reason, "missing_counts");
      writeFileSync(join(dir, "airway_rawcounts.csv"), VALID_COUNTS);
      const noMeta = airwayInputAvailability();
      assert.equal(noMeta.kind, "blocked");
      assert.equal(noMeta.reason, "missing_metadata");
    } finally {
      if (prev === undefined) delete process.env.AIRWAY_INPUT_DIR;
      else process.env.AIRWAY_INPUT_DIR = prev;
    }
  });

  it("never reports available just because files exist (structure must be verified)", () => {
    const dir = tempDir("airway-present-");
    const prev = process.env.AIRWAY_INPUT_DIR;
    process.env.AIRWAY_INPUT_DIR = dir;
    try {
      // 2-gene synthetic counts 结构不满足锁定 63677 基因 -> present_unverified，
      // 绝不把"文件存在"当 available/verified。
      writeFileSync(join(dir, "airway_rawcounts.csv"), VALID_COUNTS);
      writeFileSync(join(dir, "airway_metadata.csv"), VALID_METADATA);
      const out = airwayInputAvailability();
      assert.equal(out.kind, "present_unverified");
      if (out.kind === "present_unverified") {
        assert.equal(out.reason, "invalid_counts");
        assert.match(out.detail, /63677/);
      }
    } finally {
      if (prev === undefined) delete process.env.AIRWAY_INPUT_DIR;
      else process.env.AIRWAY_INPUT_DIR = prev;
    }
  });

  it("returns available only after real byte structure verification, with honest flags", () => {
    const dir = tempDir("airway-avail-");
    const prev = process.env.AIRWAY_INPUT_DIR;
    process.env.AIRWAY_INPUT_DIR = dir;
    try {
      writeFileSync(join(dir, "airway_rawcounts.csv"), FULL_COUNTS);
      writeFileSync(join(dir, "airway_metadata.csv"), VALID_METADATA);
      const out = airwayInputAvailability();
      assert.equal(out.kind, "available");
      if (out.kind === "available") {
        assert.equal(out.source, "local_dir");
        assert.match(out.countsHash, /^[0-9a-f]{64}$/);
        assert.match(out.metadataHash, /^[0-9a-f]{64}$/);
        assert.equal(out.structuralVerified, true);   // 真实字节 + 结构已核验
        assert.equal(out.sourceVerified, false);      // 本机定位不等于来源 verified
        assert.equal(out.environmentVerified, false); // 结构合格不等于环境 verified
      }
    } finally {
      if (prev === undefined) delete process.env.AIRWAY_INPUT_DIR;
      else process.env.AIRWAY_INPUT_DIR = prev;
    }
  });
});

describe("airway metadata and counts validation", () => {
  it("accepts a well-formed paired metadata", () => {
    assert.equal(validateAirwayMetadata(VALID_METADATA), null);
  });

  it("rejects wrong group or a mislabeled cell line", () => {
    const wrongGroup = VALID_METADATA.replace("SRR1039509,treated", "SRR1039509,control");
    assert.match(validateAirwayMetadata(wrongGroup)!, /group 应为 treated/);
    // cell line mislabeled: SRR1039520 must be N061011, not N61311
    const misCell = VALID_METADATA.replace("SRR1039520,control,N061011", "SRR1039520,control,N61311");
    assert.match(validateAirwayMetadata(misCell)!, /celltype 应为 N061011/);
    const duplicateRun = VALID_METADATA.replace("SRR1039521,treated", "SRR1039520,treated");
    assert.match(validateAirwayMetadata(duplicateRun)!, /重复样本/);
  });

  it("rejects missing columns or wrong sample count", () => {
    const noCol = "sample,group\nSRR1039508,control\n";
    assert.match(validateAirwayMetadata(noCol)!, /缺少 sample\/group\/celltype/);
    const short = VALID_METADATA.split("\n").slice(0, 4).join("\n");
    assert.match(validateAirwayMetadata(short)!, /应有 8 个样本/);
  });

  it("accepts integer counts aligned to the 8 locked samples", () => {
    assert.equal(validateAirwayCounts(FULL_COUNTS), null);
  });

  it("rejects non-integer counts, missing sample columns, and ragged rows", () => {
    const nonInt = FULL_COUNTS.replace(",1,2,3", ",1.5,2,3");
    assert.match(validateAirwayCounts(nonInt)!, /非非负整数/);
    // 8 列但列名错误：SRR1039521 换成未锁定的 SRR9999999 → 缺少 SRR1039521
    const missingCol = FULL_COUNTS.replace("SRR1039521", "SRR9999999");
    assert.match(validateAirwayCounts(missingCol)!, /缺少样本列 SRR1039521/);
    const ragged = FULL_COUNTS.replace("ENSG00000000010,1,2,3,4,5,6,7,8", "ENSG00000000010,1,2,3");
    assert.match(validateAirwayCounts(ragged)!, /列数不一致/);
    const truncated = FULL_COUNTS.split("\n").slice(0, -1).join("\n");
    assert.match(validateAirwayCounts(truncated)!, /应有表头 \+ 63677 个基因行/);
    const duplicate = FULL_COUNTS.replace("ENSG00000000002,1,2", "ENSG00000000001,1,2");
    assert.match(validateAirwayCounts(duplicate)!, /重复 gene ID/);
    assert.match(validateAirwayCounts(FULL_COUNTS.replace(",1,2,3,4,5,6,7,8", ",9007199254740992,2,3,4,5,6,7,8"))!, /安全整数/);
  });

  it("treats the two-gene synthetic fixture as structural only", () => {
    assert.match(validateAirwayCounts(VALID_COUNTS)!, /应有表头 \+ 63677 个基因行/);
    const result = freezeAirwayInput({ counts: VALID_COUNTS, metadata: VALID_METADATA });
    assert.equal(result.kind, "blocked");
    if (result.kind === "blocked") assert.equal(result.reason, "invalid_counts");
  });
});

describe("airway input freeze", () => {
  it("freezes a valid counts+metadata pair into a deterministic fingerprint", () => {
    const a = freezeAirwayInput({ counts: FULL_COUNTS, metadata: VALID_METADATA });
    const b = freezeAirwayInput({ counts: FULL_COUNTS, metadata: VALID_METADATA });
    assert.equal(a.kind, "frozen");
    assert.equal(b.kind, "frozen");
    if (a.kind === "frozen" && b.kind === "frozen") {
      assert.equal(a.fingerprint, b.fingerprint);
      assert.match(a.fingerprint, /^[0-9a-f]{64}$/);
      assert.match(a.countsHash, /^[0-9a-f]{64}$/);
      assert.equal(a.contractId, "airway-freeze-v2");
      assert.equal(a.releaseId, "bioconductor-3.22-airway-1.30.0");
      const legacyFingerprint = createHash("sha256")
        .update(`airway-freeze-v1\n${a.countsHash}\n${a.metadataHash}\n`, "utf8")
        .digest("hex");
      assert.notEqual(a.fingerprint, legacyFingerprint, "v2 must invalidate legacy fingerprint semantics");
      // 结构合格只给 structuralVerified；来源/环境/production_ready 恒为 false。
      assert.equal(a.structuralVerified, true);
      assert.equal(a.sourceVerified, false);
      assert.equal(a.environmentVerified, false);
      assert.equal(a.productionReady, false);
    }
  });

  it("changes the fingerprint when counts or metadata drift", () => {
    const a = freezeAirwayInput({ counts: FULL_COUNTS, metadata: VALID_METADATA });
    const drifted = freezeAirwayInput({
      counts: FULL_COUNTS.replace(",1,2,3,4,5,6,7,8", ",9,2,3,4,5,6,7,8"),
      metadata: VALID_METADATA,
    });
    assert.equal(a.kind, "frozen");
    assert.equal(drifted.kind, "frozen");
    if (a.kind === "frozen" && drifted.kind === "frozen") {
      assert.notEqual(a.fingerprint, drifted.fingerprint);
    }
  });

  it("blocks instead of fabricating when inputs are missing or invalid", () => {
    assert.equal(freezeAirwayInput({}).kind, "blocked");
    assert.equal(freezeAirwayInput({ counts: FULL_COUNTS }).kind, "blocked");
    assert.equal(freezeAirwayInput({ counts: FULL_COUNTS, metadata: "" }).kind, "blocked");

    const bad = freezeAirwayInput({ counts: "garbage", metadata: VALID_METADATA });
    assert.equal(bad.kind, "blocked");
    if (bad.kind === "blocked") assert.equal(bad.reason, "invalid_counts");

    const badMeta = freezeAirwayInput({ counts: FULL_COUNTS, metadata: "sample,group,celltype\nX,control,Y\n" });
    assert.equal(badMeta.kind, "blocked");
    if (badMeta.kind === "blocked") assert.equal(badMeta.reason, "invalid_metadata");
  });

  it("pins its string inputs once: validation and hashes describe the same snapshot (WB6A)", () => {
    // Deterministic getter proxy: every later access would observe different
    // (still structurally valid) content. The pre-WB6A code read input.counts
    // three times (missing-check, validate, hash) and could validate one
    // snapshot while hashing another; the freeze must read each input exactly
    // once and derive validation + hashes from that one pinned snapshot.
    let countsCalls = 0;
    const input: { counts?: string; metadata?: string } = {
      get counts(): string | undefined {
        countsCalls += 1;
        return countsCalls === 1
          ? FULL_COUNTS
          : FULL_COUNTS.replace(",1,2,3,4,5,6,7,8", ",9,2,3,4,5,6,7,8");
      },
      metadata: VALID_METADATA,
    };
    const out = freezeAirwayInput(input);
    assert.equal(out.kind, "frozen");
    assert.equal(countsCalls, 1, "input.counts must be read exactly once (pinned snapshot)");
    if (out.kind === "frozen") {
      assert.equal(
        out.countsHash,
        createHash("sha256").update(FULL_COUNTS, "utf8").digest("hex"),
        "hash must describe the first-read snapshot, not a later getter value",
      );
    }
  });
});

describe("airway input trusted-boundary reads (CTRL-226-loader-links)", () => {
  function sha256Of(p: string): string {
    return createHash("sha256").update(readFileSync(p)).digest("hex");
  }

  function supportsSymlink(dir: string): boolean {
    const target = join(dir, `_probe_target_${process.pid}.txt`);
    const link = join(dir, `_probe_link_${process.pid}`);
    try {
      writeFileSync(target, "x");
      symlinkSync(target, link, process.platform === "win32" ? "file" : undefined);
      const ok = lstatSync(link).isSymbolicLink();
      rmSync(link, { force: true });
      rmSync(target, { force: true });
      return ok;
    } catch {
      try { rmSync(link, { force: true }); } catch { /* ignore */ }
      try { rmSync(target, { force: true }); } catch { /* ignore */ }
      return false;
    }
  }

  function supportsDirSymlink(dir: string): boolean {
    const target = join(dir, `_probe_dirtarget_${process.pid}`);
    const link = join(dir, `_probe_dirlink_${process.pid}`);
    try {
      mkdirSync(target);
      symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
      const ok = lstatSync(link).isSymbolicLink();
      rmSync(link, { recursive: true, force: true });
      rmSync(target, { recursive: true, force: true });
      return ok;
    } catch {
      try { rmSync(link, { recursive: true, force: true }); } catch { /* ignore */ }
      try { rmSync(target, { recursive: true, force: true }); } catch { /* ignore */ }
      return false;
    }
  }

  function setDir(dir: string): () => void {
    const prev = process.env.AIRWAY_INPUT_DIR;
    process.env.AIRWAY_INPUT_DIR = dir;
    return () => {
      if (prev === undefined) delete process.env.AIRWAY_INPUT_DIR;
      else process.env.AIRWAY_INPUT_DIR = prev;
    };
  }

  it("refuses a symlinked input before reading it (boundary, not structure)", (t) => {
    const dir = tempDir("airway-link-");
    const real = tempDir("airway-link-real-");
    if (!supportsSymlink(dir)) {
      t.skip("symlinks unsupported on this platform/account");
      return;
    }
    // The trusted dir only holds a symlink to a VALID counts file living outside.
    // If the loader followed the symlink it would parse valid structure and report
    // `available`; it must instead refuse at the boundary before reading.
    writeFileSync(join(real, "airway_rawcounts.csv"), FULL_COUNTS);
    const before = sha256Of(join(real, "airway_rawcounts.csv"));
    symlinkSync(join(real, "airway_rawcounts.csv"), join(dir, "airway_rawcounts.csv"), process.platform === "win32" ? "file" : undefined);
    writeFileSync(join(dir, "airway_metadata.csv"), VALID_METADATA);
    const restore = setDir(dir);
    try {
      const out = airwayInputAvailability();
      assert.equal(out.kind, "blocked");
      if (out.kind === "blocked") assert.equal(out.reason, "symlink");
    } finally {
      restore();
      assert.equal(sha256Of(join(real, "airway_rawcounts.csv")), before, "symlink target must stay byte-identical");
    }
  });

  it("refuses when the configured input dir is a symlink/junction", (t) => {
    const real = tempDir("airway-realdir-");
    writeFileSync(join(real, "airway_rawcounts.csv"), FULL_COUNTS);
    writeFileSync(join(real, "airway_metadata.csv"), VALID_METADATA);
    const parent = tempDir("airway-dirparent-");
    if (!supportsDirSymlink(parent)) {
      t.skip("directory symlinks unsupported on this platform/account");
      return;
    }
    const link = join(parent, "airway-linkdir");
    symlinkSync(real, link, process.platform === "win32" ? "junction" : "dir");
    const restore = setDir(link);
    try {
      const out = airwayInputAvailability();
      assert.equal(out.kind, "blocked");
      if (out.kind === "blocked") assert.equal(out.reason, "untrusted_dir");
    } finally {
      restore();
    }
  });

  it("refuses a hardlinked input before reading it", (t) => {
    const dir = tempDir("airway-hard-");
    const real = tempDir("airway-hard-real-");
    const src = join(real, "source.csv");
    writeFileSync(src, FULL_COUNTS);
    let linked = false;
    try {
      linkSync(src, join(dir, "airway_rawcounts.csv")); // nlink becomes 2
      linked = true;
    } catch {
      linked = false;
    }
    if (!linked) {
      t.skip("hardlinks unsupported on this platform/filesystem");
      return;
    }
    writeFileSync(join(dir, "airway_metadata.csv"), VALID_METADATA);
    const before = sha256Of(src);
    const restore = setDir(dir);
    try {
      const out = airwayInputAvailability();
      assert.equal(out.kind, "blocked");
      if (out.kind === "blocked") assert.equal(out.reason, "hardlink");
    } finally {
      restore();
      assert.equal(sha256Of(src), before, "hardlink source must stay byte-identical");
    }
  });

  it("refuses counts and metadata that alias the same inode via hardlink", (t) => {
    const dir = tempDir("airway-alias-");
    writeFileSync(join(dir, "airway_rawcounts.csv"), FULL_COUNTS);
    let linked = false;
    try {
      linkSync(join(dir, "airway_rawcounts.csv"), join(dir, "airway_metadata.csv"));
      linked = true;
    } catch {
      linked = false;
    }
    if (!linked) {
      t.skip("hardlinks unsupported on this platform/filesystem");
      return;
    }
    const restore = setDir(dir);
    try {
      const out = airwayInputAvailability();
      assert.equal(out.kind, "blocked");
      if (out.kind === "blocked") assert.equal(out.reason, "hardlink");
    } finally {
      restore();
    }
  });

  it("refuses a non-regular input (directory) before reading", () => {
    const dir = tempDir("airway-nonreg-");
    mkdirSync(join(dir, "airway_rawcounts.csv")); // directory masquerading as counts
    writeFileSync(join(dir, "airway_metadata.csv"), VALID_METADATA);
    const restore = setDir(dir);
    try {
      const out = airwayInputAvailability();
      assert.equal(out.kind, "blocked");
      if (out.kind === "blocked") assert.equal(out.reason, "not_regular");
    } finally {
      restore();
    }
  });

  it("refuses a relative (non-absolute) input directory", () => {
    const restore = setDir("relative/restricted/path");
    try {
      const out = airwayInputAvailability();
      assert.equal(out.kind, "blocked");
      if (out.kind === "blocked") assert.equal(out.reason, "untrusted_dir");
    } finally {
      restore();
    }
  });
});
