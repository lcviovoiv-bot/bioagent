import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BIOMNI_DATA_LAKE_CATALOG,
  BIOMNI_DATA_LAKE_SUPPLEMENT,
  describeBiomniDataLakeFile,
  previewBiomniDataLakeFile,
  resolveBiomniDataLakePath,
  searchBiomniDataLake,
  withInjectedDataLakePath,
} from "../src/lib/agent/biomni/data-lake";
import { biomniCatalogDigest, biomniTool, runBiomniTool } from "../src/lib/agent/biomni/registry";

describe("biomni data lake catalog", () => {
  it("ships the upstream env_desc inventory", () => {
    assert.ok(BIOMNI_DATA_LAKE_CATALOG.length >= 70);
    assert.ok(describeBiomniDataLakeFile("sgRNA_KO_SP_human.txt"));
    assert.ok(describeBiomniDataLakeFile("DepMap_Model.csv"));
  });

  it("registers the toolchain data/service assets as honest platform supplement entries", () => {
    // chain_* 资产需要的数据/服务：上游 env_desc.py 没有，按同一 schema（id + description）
    // 单独登记，且必须如实写明「大小/哈希待补」，不得伪造来源或 hash。
    const expected = [
      "archs4/human_gene_v2.latest.h5",
      "ddinter_2.0_all_interactions.csv",
      "celltypist/Immune_All_Low.pkl",
      "ima/ima_atlas_celltype_map.json",
      "synapse/datasets",
    ];
    assert.deepEqual(BIOMNI_DATA_LAKE_SUPPLEMENT.map((e) => e.id), expected);
    for (const id of expected) {
      assert.ok(BIOMNI_DATA_LAKE_CATALOG.some((e) => e.id === id), id + " must be in the effective catalog");
      const entry = describeBiomniDataLakeFile(id);
      assert.ok(entry, id);
      assert.match(entry!.description, /待补/, id + " must state that size/hash are pending");
      assert.deepEqual(Object.keys(entry!).sort(), ["description", "id"]);
    }
    assert.ok(searchBiomniDataLake("celltypist", 10).some((h) => h.id.startsWith("celltypist/")));
    assert.ok(searchBiomniDataLake("ARCHS4", 10).some((h) => h.id.startsWith("archs4/")));
  });

  it("searches by filename and description tokens", () => {
    const hits = searchBiomniDataLake("sgRNA", 10);
    assert.ok(hits.some((h) => h.id.includes("sgRNA")));
    const dep = searchBiomniDataLake("cancer cell lines", 10);
    assert.ok(dep.some((h) => h.id.startsWith("DepMap")));
  });

  it("exposes native BioAgent tools for list/search/describe", async () => {
    for (const name of [
      "list_biomni_data_lake",
      "search_biomni_data_lake",
      "describe_biomni_data_lake_file",
    ]) {
      const meta = biomniTool(name);
      assert.ok(meta, name);
      assert.equal(meta!.kind, "native");
      assert.equal(meta!.module, "data_lake");
    }
    const listed = await runBiomniTool("list_biomni_data_lake", JSON.stringify({ limit: 5 }));
    assert.match(listed, /BioAgent 数据湖/);
    assert.match(listed, /affinity_capture-ms\.parquet|DepMap|sgRNA/);

    const searched = await runBiomniTool(
      "search_biomni_data_lake",
      JSON.stringify({ query: "BindingDB", limit: 5 }),
    );
    assert.match(searched, /BindingDB_All_202409\.tsv/);

    const described = await runBiomniTool(
      "describe_biomni_data_lake_file",
      JSON.stringify({ file_id: "sgRNA_KO_SP_human.txt", preview: false }),
    );
    assert.match(described, /sgRNA knockout data for human/i);
  });

  it("mentions the data lake in the system-prompt digest", () => {
    assert.match(biomniCatalogDigest(), /数据湖/);
    assert.match(biomniCatalogDigest(), /list_biomni_data_lake/);
  });

  it("injects BIOMNI_DATA_LAKE_PATH into routed tool args", () => {
    const prev = process.env.BIOMNI_DATA_LAKE_PATH;
    process.env.BIOMNI_DATA_LAKE_PATH = "/vol8/biomni/data_lake";
    try {
      assert.equal(resolveBiomniDataLakePath(), "/vol8/biomni/data_lake");
      const merged = withInjectedDataLakePath({ gene_name: "TP53" });
      assert.equal(merged.data_lake_path, "/vol8/biomni/data_lake");
      assert.equal(merged.gene_name, "TP53");
      const kept = withInjectedDataLakePath({ gene_name: "TP53", data_lake_path: "/custom" });
      assert.equal(kept.data_lake_path, "/custom");
    } finally {
      if (prev === undefined) delete process.env.BIOMNI_DATA_LAKE_PATH;
      else process.env.BIOMNI_DATA_LAKE_PATH = prev;
    }
  });

  it("previews text files when a lake directory is mounted", () => {
    const dir = mkdtempSync(join(tmpdir(), "biomni-lake-"));
    writeFileSync(join(dir, "sgRNA_KO_SP_human.txt"), "guide\tgene\nAAAA\tTP53\n", "utf8");
    const prev = process.env.BIOMNI_DATA_LAKE_PATH;
    process.env.BIOMNI_DATA_LAKE_PATH = dir;
    try {
      const out = previewBiomniDataLakeFile("sgRNA_KO_SP_human.txt", 200);
      assert.equal(out.ok, true);
      assert.match(out.text, /TP53/);
    } finally {
      if (prev === undefined) delete process.env.BIOMNI_DATA_LAKE_PATH;
      else process.env.BIOMNI_DATA_LAKE_PATH = prev;
    }
  });

  it("registers design_knockout_sgrna as a routed lake-backed tool", () => {
    const meta = biomniTool("design_knockout_sgrna");
    assert.ok(meta);
    assert.equal(meta!.kind, "routed");
    assert.ok(meta!.needs?.includes("large-data"));
    assert.equal(meta!.pipelineId, "molbio-clone-v1");
  });
});
