/**
 * `GET /api/pipelines/catalog` — the nf-core catalog.
 *
 * INV-05 §1.2 is the one endpoint whose upstream schema is known verbatim, so the
 * shape assertions here are exact. Two negative claims are also pinned, because both
 * have been proposed as "simplifications": this catalog is NOT the source of the 66
 * `hpcToolId`s, and revisions must not be duplicated outside `nextflow.ts`.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { NFCORE_WORKFLOWS } from "../../src/lib/pipelines/nextflow";
import {
  catalogEntryFor,
  pinnedRevision,
  pipelineCatalog,
  pipelineDocsUrl,
  pipelineUrl,
} from "../../src/lib/pipelines/nf-core-catalog";
import { HPC_TOOL_CATALOG } from "../../src/lib/hpc/tool-catalog";

describe("pipeline catalog: shape", () => {
  const { pipelines } = pipelineCatalog();

  it("publishes every workflow in nextflow.ts, in order, with no silent drops", () => {
    assert.equal(pipelines.length, NFCORE_WORKFLOWS.length);
    assert.deepEqual(
      pipelines.map((entry) => entry.name),
      NFCORE_WORKFLOWS.map((workflow) => workflow.name),
    );
  });

  it("carries the exact upstream field set", () => {
    for (const entry of pipelines) {
      assert.deepEqual(Object.keys(entry).sort(), [
        "dag",
        "description",
        "documentation_url",
        "generated_outputs",
        "name",
        "pipeline_url",
        "required_inputs",
        "revision",
      ]);
    }
  });

  it("derives pipeline_url / documentation_url rather than storing a second copy", () => {
    for (const entry of pipelines) {
      assert.equal(entry.pipeline_url, `https://github.com/nf-core/${entry.name}`);
      assert.equal(entry.documentation_url, `https://nf-co.re/${entry.name}`);
      assert.equal(pipelineUrl(entry.name), entry.pipeline_url);
      assert.equal(pipelineDocsUrl(entry.name), entry.documentation_url);
    }
  });

  it("pins exactly the revision that nextflow.ts pins", () => {
    for (const entry of pipelines) {
      assert.equal(entry.revision, pinnedRevision(entry.name), `${entry.name} 的 revision 漂移了`);
      assert.match(entry.revision, /^\d+\.\d+\.\d+$/);
    }
  });

  it("describes inputs and outputs for every workflow", () => {
    for (const entry of pipelines) {
      assert.ok(entry.required_inputs.length > 0, `${entry.name} 没有声明必需输入`);
      assert.ok(entry.generated_outputs.length > 0, `${entry.name} 没有声明产物`);
      assert.ok(entry.description.length > 0);
    }
  });
});

describe("pipeline catalog: DAG metadata", () => {
  const { pipelines } = pipelineCatalog();

  it("gives every workflow a process graph", () => {
    for (const entry of pipelines) {
      assert.ok(entry.dag, `${entry.name} 缺少 DAG`);
      assert.ok(entry.dag!.nodes.length >= 3, `${entry.name} 的 DAG 太小`);
      assert.ok(entry.dag!.edges.length >= 2, `${entry.name} 的 DAG 没有边`);
    }
  });

  it("never references a node it did not declare", () => {
    for (const entry of pipelines) {
      const names = new Set(entry.dag!.nodes.map((node) => node.name));
      for (const [from, to] of entry.dag!.edges) {
        assert.ok(names.has(from), `${entry.name}: 边引用了未声明的 ${from}`);
        assert.ok(names.has(to), `${entry.name}: 边引用了未声明的 ${to}`);
      }
    }
  });

  it("declares each process once and ends the genomic pipelines with MultiQC", () => {
    for (const entry of pipelines) {
      const names = entry.dag!.nodes.map((node) => node.name);
      assert.equal(new Set(names).size, names.length, `${entry.name} 有重复节点`);
      if (entry.name === "fetchngs") continue; // download-only: no QC step
      assert.equal(names[names.length - 1], "MULTIQC", `${entry.name} 的 DAG 最后一步不是 MULTIQC`);
    }
  });
});

describe("pipeline catalog: boundaries", () => {
  it("is not the hpcToolId registry (no overlap in identity)", () => {
    const toolIds = new Set(HPC_TOOL_CATALOG.map((tool) => tool.id));
    for (const entry of pipelineCatalog().pipelines) {
      assert.equal(toolIds.has(entry.name), false, `管线 ${entry.name} 不能同时是 hpcToolId`);
      assert.equal(Object.prototype.hasOwnProperty.call(entry, "hpcToolId"), false);
    }
  });

  it("returns null (and logs) for a workflow with no mapped graph", () => {
    assert.equal(catalogEntryFor("not-a-workflow"), null);
    assert.equal(catalogEntryFor("rnaseq")?.name, "rnaseq");
  });

  it("pinnedRevision is null for an unknown name, never a default", () => {
    assert.equal(pinnedRevision("nope"), null);
    assert.equal(pinnedRevision("rnaseq"), "3.14.0");
  });
});
