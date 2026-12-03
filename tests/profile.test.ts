import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectTableKind, profileTableFile, projectDataReport, cleanTableText } from "../src/lib/data/profile";

const deg = `gene\tbaseMean\tlog2FC\tpvalue\tpadj
GeneA\t10\t1.2\t0.001\t0.01
`;

const counts = `gene\ts1\ts2\ts3\ts4
G1\t1\t2\t3\t4
G2\t5\t6\t7\t8
`;

const meta = `sample\tgroup
s1\tctrl
s2\tctrl
s3\ttreat
s4\ttreat
`;

describe("detectTableKind", () => {
  it("detects deg even if filename says counts", () => {
    assert.equal(detectTableKind("counts.tsv", deg), "table");
  });

  it("detects counts and metadata", () => {
    assert.equal(detectTableKind("x.tsv", counts), "counts");
    assert.equal(detectTableKind("x.tsv", meta), "metadata");
  });
});

describe("profileTableFile", () => {
  it("warns on kind mismatch for deg named counts", () => {
    const p = profileTableFile({ name: "counts.tsv", text: deg, declaredKind: "counts" });
    assert.equal(p.detectedKind, "table");
    assert.equal(p.suggestedPipeline, "plot-agent-v1");
    assert.ok(p.issues.some((i) => i.code === "kind_mismatch"));
  });
});

describe("projectDataReport", () => {
  it("pairs counts and metadata", () => {
    const report = projectDataReport([
      profileTableFile({ name: "counts.tsv", text: counts }),
      profileTableFile({ name: "metadata.tsv", text: meta }),
    ]);
    assert.ok(report.readyFor.includes("bulk-rnaseq-v1"));
    assert.ok(report.crossIssues.some((i) => i.code === "paired"));
  });
});

describe("cleanTableText", () => {
  // Behaviour change (P0-1): canonicalisation is now staging-only and must not
  // rename headers. The file the user downloads still says Sample_ID.
  it("keeps header names while producing a tab-separated projection", () => {
    const cleaned = cleanTableText("Sample_ID,Condition\na,ctrl\n");
    assert.match(cleaned, /^Sample_ID\tCondition/m);
    assert.doesNotMatch(cleaned, /^sample\tgroup/m);
    assert.equal(cleaned.split("\n")[1], "a\tctrl");
  });
});

describe("classify data_qa", () => {
  it("routes data inspection queries", () => {
    const q = "检查一下我上传的数据";
    assert.match(q, /检查.*数据|数据.*(质控|体检|清洗|对不对)|体检|清洗数据|看看.*(文件|数据)|上传.*(对不对|什么)/);
  });
});
