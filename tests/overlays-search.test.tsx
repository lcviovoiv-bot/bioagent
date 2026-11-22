import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildSearchHits, fileHitHref } from "../src/components/workbench/biomni/overlays";
import type { ListedFile, SidebarTask } from "../src/components/workbench/biomni/BiomniShell";

/**
 * P1-1: Ctrl+K must reach the artifact in one click, and 「仅此项目」 must
 * actually filter. Both were reported broken: the file hit opened the drive
 * without a preview target, and the project toggle was passed but ignored.
 */

const LABELS = { task: "任务", file: "文件", project: "项目" };

function task(id: string, title: string, projectId?: string): SidebarTask {
  return {
    id,
    conversationId: `c-${id}`,
    planId: `plan-${id}`,
    title,
    status: "completed",
    pipelineId: "fastq-qc",
    projectId,
    createdAt: "2026-11-21T00:00:00.000Z",
  };
}

function file(name: string, projectId?: string): ListedFile {
  return { id: `f-${name}`, name, relPath: `u/p/in/${name}`, projectId };
}

describe("fileHitHref", () => {
  it("carries the preview target so one click opens the file", () => {
    const href = fileHitHref({ name: "counts.tsv", relPath: "u/p/in/counts.tsv" });
    const params = new URL(href, "https://example.test").searchParams;
    assert.equal(params.get("previewFile"), "counts.tsv");
    assert.equal(params.get("relPath"), "u/p/in/counts.tsv");
    assert.equal(params.get("drive"), "project-drive");
  });

  it("still points at the drive when relPath is unknown", () => {
    const href = fileHitHref({ name: "plot.png" });
    const params = new URL(href, "https://example.test").searchParams;
    assert.equal(params.get("previewFile"), "plot.png");
    assert.equal(params.get("relPath"), null);
  });
});

describe("buildSearchHits: onlyProject", () => {
  const tasks = [task("t1", "Welch t-test", "p-a"), task("t2", "DESeq2 run", "p-b")];
  const files = [file("counts.tsv", "p-a"), file("other.csv", "p-b")];

  it("filters to the current project when the toggle is on", () => {
    const hits = buildSearchHits({
      kind: "all",
      query: "",
      tasks,
      files,
      onlyProject: true,
      currentProjectId: "p-a",
      labels: LABELS,
    });
    assert.deepEqual(
      hits.filter((h) => h.id.startsWith("t-")).map((h) => h.title),
      ["Welch t-test"],
    );
    assert.ok(
      hits.filter((h) => h.id.startsWith("f-")).every((h) => h.href.includes("counts.tsv")),
      "only this project's files show up",
    );
  });

  it("returns everything when the toggle is off", () => {
    const hits = buildSearchHits({
      kind: "all",
      query: "",
      tasks,
      files,
      onlyProject: false,
      currentProjectId: "p-a",
      labels: LABELS,
    });
    assert.equal(hits.filter((h) => h.id.startsWith("t-")).length, 2);
    assert.equal(hits.filter((h) => h.id.startsWith("f-")).length, 2);
  });

  it("does not filter when the toggle is on but no project is selected", () => {
    // Without a current project there is nothing to scope to; filtering to
    // "undefined" would hide every hit and look like the search is broken.
    const hits = buildSearchHits({
      kind: "tasks",
      query: "",
      tasks,
      files: [],
      onlyProject: true,
      labels: LABELS,
    });
    assert.equal(hits.length, 2);
  });

  it("matches the query case-insensitively", () => {
    const hits = buildSearchHits({
      kind: "tasks",
      query: "deseq",
      tasks,
      files: [],
      onlyProject: false,
      labels: LABELS,
    });
    assert.deepEqual(hits.map((h) => h.title), ["DESeq2 run"]);
  });

  it("routes file hits through the preview deep link", () => {
    const hits = buildSearchHits({
      kind: "files",
      query: "counts",
      tasks: [],
      files,
      onlyProject: false,
      labels: LABELS,
    });
    assert.equal(hits.length, 1);
    assert.match(hits[0]!.href, /previewFile=counts\.tsv/);
  });
});
