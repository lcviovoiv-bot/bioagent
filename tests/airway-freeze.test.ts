import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AIRWAY_LOCK,
  AIRWAY_SAMPLES,
  AIRWAY_THRESHOLDS,
  airwayAcceptanceCriteria,
  airwayInputAvailability,
  airwayLockSummary,
  freezeAirwayInput,
  validateAirwayCounts,
  validateAirwayMetadata,
} from "../src/lib/agent/airway-freeze";

// 结构合法的小样例 —— 非真实 airway 64102 基因数据，仅用于校验结构/冻结逻辑。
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
    assert.equal(AIRWAY_LOCK.nGenes, 64102);
    assert.equal(AIRWAY_THRESHOLDS.padjMax, 0.05);
    assert.equal(AIRWAY_THRESHOLDS.log2fcMinAbs, 1);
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
    const dir = mkdtempSync(join(tmpdir(), "airway-input-"));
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
      writeFileSync(join(dir, "airway_metadata.csv"), VALID_METADATA);
      const avail = airwayInputAvailability();
      assert.equal(avail.kind, "available");
      if (avail.kind === "available") assert.equal(avail.source, "local_dir");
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
  });

  it("rejects missing columns or wrong sample count", () => {
    const noCol = "sample,group\nSRR1039508,control\n";
    assert.match(validateAirwayMetadata(noCol)!, /缺少 sample\/group\/celltype/);
    const short = VALID_METADATA.split("\n").slice(0, 4).join("\n");
    assert.match(validateAirwayMetadata(short)!, /应有 8 个样本/);
  });

  it("accepts integer counts aligned to the 8 locked samples", () => {
    assert.equal(validateAirwayCounts(VALID_COUNTS), null);
  });

  it("rejects non-integer counts, missing sample columns, and ragged rows", () => {
    const nonInt = VALID_COUNTS.replace("100,120", "100.5,120");
    assert.match(validateAirwayCounts(nonInt)!, /非非负整数/);
    // 8 列但列名错误：SRR1039521 换成未锁定的 SRR9999999 → 缺少 SRR1039521
    const missingCol = VALID_COUNTS.replace("SRR1039521", "SRR9999999");
    assert.match(validateAirwayCounts(missingCol)!, /缺少样本列 SRR1039521/);
    const ragged = VALID_COUNTS + "\nENSG00000000010,1,2,3";
    assert.match(validateAirwayCounts(ragged)!, /列数不一致/);
  });
});

describe("airway input freeze", () => {
  it("freezes a valid counts+metadata pair into a deterministic fingerprint", () => {
    const a = freezeAirwayInput({ counts: VALID_COUNTS, metadata: VALID_METADATA });
    const b = freezeAirwayInput({ counts: VALID_COUNTS, metadata: VALID_METADATA });
    assert.equal(a.kind, "frozen");
    assert.equal(b.kind, "frozen");
    if (a.kind === "frozen" && b.kind === "frozen") {
      assert.equal(a.fingerprint, b.fingerprint);
      assert.match(a.fingerprint, /^[0-9a-f]{64}$/);
      assert.match(a.countsHash, /^[0-9a-f]{64}$/);
    }
  });

  it("changes the fingerprint when counts or metadata drift", () => {
    const a = freezeAirwayInput({ counts: VALID_COUNTS, metadata: VALID_METADATA });
    const drifted = freezeAirwayInput({
      counts: VALID_COUNTS.replace("100,120", "101,120"),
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
    assert.equal(freezeAirwayInput({ counts: VALID_COUNTS }).kind, "blocked");
    assert.equal(freezeAirwayInput({ counts: VALID_COUNTS, metadata: "" }).kind, "blocked");

    const bad = freezeAirwayInput({ counts: "garbage", metadata: VALID_METADATA });
    assert.equal(bad.kind, "blocked");
    if (bad.kind === "blocked") assert.equal(bad.reason, "invalid_counts");

    const badMeta = freezeAirwayInput({ counts: VALID_COUNTS, metadata: "sample,group,celltype\nX,control,Y\n" });
    assert.equal(badMeta.kind, "blocked");
    if (badMeta.kind === "blocked") assert.equal(badMeta.reason, "invalid_metadata");
  });
});
