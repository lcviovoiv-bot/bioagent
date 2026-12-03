/**
 * `/api/agent/[id]/hpc-pipelines*` contracts — the Nextflow DAG surface.
 *
 * Three things this file pins that a smoke test would not:
 *   • cancel and resume are *separate* verbs, and resume only continues a stopped run;
 *   • the lineage endpoints describe provenance, they do not stream bytes;
 *   • there is no path-style task list (`/tasks/{x}` 404s upstream — INV-05 §1.3).
 */

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { MemoryHpcStore, setHpcStore } from "../../src/lib/hpc/store";
import {
  cancelHpcPipeline,
  contentTypeFor,
  hpcPipelineDag,
  hpcPipelineInfo,
  hpcPipelineLineageOutput,
  hpcPipelineLineageOutputs,
  hpcPipelineLogs,
  hpcPipelineReports,
  hpcPipelineTaskLog,
  hpcPipelineTasks,
  listHpcPipelines,
  resumeHpcPipeline,
} from "../../src/lib/hpc/handlers/pipelines";
import { jsonBody, pipelineRecord, pipelineTask, routeCtx, routeCtxWithQuery } from "./helpers";

let store: MemoryHpcStore;

beforeEach(() => {
  store = new MemoryHpcStore();
  setHpcStore(store);
});

const RESULTS = "/mnt/results/hpl_test/";

function dag() {
  return {
    nodes: [
      { name: "STAR_ALIGN", label: "STAR alignment" },
      { name: "QUANTIFY_RSEM", label: "RSEM quantification" },
      { name: "MULTIQC", label: "MultiQC report" },
    ],
    edges: [
      ["STAR_ALIGN", "QUANTIFY_RSEM"],
      ["QUANTIFY_RSEM", "MULTIQC"],
    ] as [string, string][],
  };
}

function withTasks() {
  return pipelineRecord({
    id: "hpl_test",
    status: "running",
    resultsPath: RESULTS,
    dag: dag(),
    tasks: [
      pipelineTask({
        id: "t1",
        process: "STAR_ALIGN",
        status: "succeeded",
        outputs: [`${RESULTS}star/quant.sf`],
        logText: "star ok\n",
      }),
      pipelineTask({
        id: "t2",
        process: "QUANTIFY_RSEM",
        status: "failed",
        exitCode: 1,
        outputs: [],
        logText: "rsem boom\n",
      }),
      pipelineTask({ id: "t3", process: "MULTIQC", status: "pending", outputs: [] }),
    ],
    reports: [`${RESULTS}multiqc/multiqc_report.html`],
    logText: "nextflow run 3.14.0\n",
  });
}

describe("GET /hpc-pipelines", () => {
  it("lists pipelines for the session when the account has pipeline access", async () => {
    await store.createPipeline(pipelineRecord({ id: "hpl_a", status: "succeeded" }));
    const body = await jsonBody<any[]>(await listHpcPipelines(routeCtx()));
    assert.equal(body.length, 1);
    assert.equal(body[0].pipeline_id, "hpl_a");
    assert.equal(body[0].pipeline_url, "https://github.com/nf-core/rnaseq");
    assert.equal(body[0].revision, "3.14.0");
  });

  it("is a 403 without hpc_pipeline_access (default deny in production)", async () => {
    const response = await listHpcPipelines(routeCtx({ env: { NODE_ENV: "production" } as NodeJS.ProcessEnv }));
    assert.equal(response.status, 403);
    const body = await jsonBody(response);
    assert.equal(body.code, "hpc_pipeline_access_denied");
    assert.match(body.hint, /hpc_pipeline_access/);
  });

  it("counts tasks in the list projection", async () => {
    await store.createPipeline(withTasks());
    const [row] = await jsonBody<any[]>(await listHpcPipelines(routeCtx()));
    assert.equal(row.tasks_total, 3);
    assert.equal(row.tasks_done, 1);
    assert.equal(row.tasks_failed, 1);
  });
});

describe("POST /hpc-pipelines/[pid]/cancel", () => {
  it("cancels a mock-backed run and stops its running tasks", async () => {
    const record = withTasks();
    await store.createPipeline(record);

    const response = await cancelHpcPipeline(routeCtx(), record.id);
    assert.equal(response.status, 200);
    const body = await jsonBody(response);
    assert.equal(body.status, "cancelled");
    assert.equal(body.cancelled, true);

    const after = (await store.getPipeline({ sessionId: "sess_1", pipelineId: record.id }))!;
    assert.equal(after.status, "cancelled");
    assert.ok(after.cancelRequestedAt);
  });

  it("refuses a terminal run", async () => {
    await store.createPipeline(pipelineRecord({ id: "hpl_done", status: "succeeded" }));
    const response = await cancelHpcPipeline(routeCtx(), "hpl_done");
    assert.equal(response.status, 409);
    assert.equal((await jsonBody(response)).code, "pipeline_already_terminal");
  });

  it("404s a pipeline of another session", async () => {
    await store.createPipeline(pipelineRecord({ id: "hpl_other", sessionId: "sess_2" }));
    assert.equal((await cancelHpcPipeline(routeCtx(), "hpl_other")).status, 404);
  });
});

describe("POST /hpc-pipelines/[pid]/resume", () => {
  it("resumes a cancelled run and keeps the tasks that already succeeded", async () => {
    await store.createPipeline(withTasks());
    await cancelHpcPipeline(routeCtx(), "hpl_test");

    const response = await resumeHpcPipeline(routeCtx(), "hpl_test");
    assert.equal(response.status, 200);
    const body = await jsonBody(response);
    assert.equal(body.status, "running");
    assert.equal(body.resumed, true);
    assert.equal(body.tasks_kept, 1);

    const after = (await store.getPipeline({ sessionId: "sess_1", pipelineId: "hpl_test" }))!;
    const byId = new Map(after.tasks.map((task) => [task.id, task]));
    assert.equal(byId.get("t1")!.status, "succeeded", "成功的任务必须保留（-resume 复用缓存）");
    assert.equal(byId.get("t2")!.status, "pending", "失败的任务要重跑");
    assert.equal(byId.get("t3")!.status, "pending");
    assert.equal(after.cancelRequestedAt, null);
    assert.equal(after.endedAt, null);
  });

  it("resumes a failed run too — that is what -resume is for", async () => {
    await store.createPipeline(pipelineRecord({ id: "hpl_failed", status: "failed", tasks: [] }));
    assert.equal((await resumeHpcPipeline(routeCtx(), "hpl_failed")).status, 200);
  });

  it("refuses to resume a run that already succeeded", async () => {
    await store.createPipeline(pipelineRecord({ id: "hpl_ok", status: "succeeded" }));
    const response = await resumeHpcPipeline(routeCtx(), "hpl_ok");
    assert.equal(response.status, 409);
    assert.equal((await jsonBody(response)).code, "pipeline_already_succeeded");
  });

  it("refuses to resume a run that is still running", async () => {
    await store.createPipeline(pipelineRecord({ id: "hpl_live", status: "running" }));
    const response = await resumeHpcPipeline(routeCtx(), "hpl_live");
    assert.equal(response.status, 409);
    assert.equal((await jsonBody(response)).code, "pipeline_already_running");
  });

  it("refuses a queued run: it has not started, so there is nothing to continue", async () => {
    await store.createPipeline(pipelineRecord({ id: "hpl_queued", status: "queued" }));
    const response = await resumeHpcPipeline(routeCtx(), "hpl_queued");
    assert.equal(response.status, 409);
    assert.equal((await jsonBody(response)).code, "pipeline_not_resumable");
  });
});

describe("GET /hpc-pipelines/[pid]/{info,dag}", () => {
  it("info rolls tasks up per process", async () => {
    await store.createPipeline(withTasks());
    const body = await jsonBody(await hpcPipelineInfo(routeCtx(), "hpl_test"));
    assert.equal(body.work_dir, "/mnt/project-files/hpc-pipelines/hpl_test");
    const star = body.processes.find((entry: any) => entry.process === "STAR_ALIGN");
    assert.deepEqual(star, { process: "STAR_ALIGN", total: 1, succeeded: 1, failed: 0, running: 0 });
    const rsem = body.processes.find((entry: any) => entry.process === "QUANTIFY_RSEM");
    assert.equal(rsem.failed, 1);
  });

  it("dag annotates nodes worst-wins", async () => {
    await store.createPipeline(withTasks());
    const body = await jsonBody(await hpcPipelineDag(routeCtx(), "hpl_test"));
    assert.equal(body.edges.length, 2);
    const statuses = Object.fromEntries(body.nodes.map((node: any) => [node.name, node.status]));
    assert.equal(statuses.STAR_ALIGN, "succeeded");
    assert.equal(statuses.QUANTIFY_RSEM, "failed");
    assert.equal(statuses.MULTIQC, "pending");
  });

  it("404s the dag when the run has no process graph", async () => {
    await store.createPipeline(pipelineRecord({ id: "hpl_nodag", dag: null }));
    const response = await hpcPipelineDag(routeCtx(), "hpl_nodag");
    assert.equal(response.status, 404);
    assert.equal((await jsonBody(response)).code, "dag_not_available");
  });
});

describe("GET /hpc-pipelines/[pid]/{logs,reports,tasks}", () => {
  it("tails the run log", async () => {
    await store.createPipeline(withTasks());
    await store.appendPipelineLog("hpl_test", "l2\nl3\n");
    const body = await jsonBody(await hpcPipelineLogs(routeCtxWithQuery("?tail=2"), "hpl_test"));
    assert.equal(body.log, "l2\nl3");
  });

  it("describes reports with a content type and a basename", async () => {
    await store.createPipeline(withTasks());
    const body = await jsonBody(await hpcPipelineReports(routeCtx(), "hpl_test"));
    assert.equal(body.reports.length, 1);
    assert.equal(body.reports[0].name, "multiqc_report.html");
    assert.equal(body.reports[0].content_type, "text/html; charset=utf-8");
    assert.equal(body.results_path, RESULTS);
  });

  it("filters tasks by process and 404s an unknown one", async () => {
    await store.createPipeline(withTasks());
    const filtered = await jsonBody(await hpcPipelineTasks(routeCtxWithQuery("?process=MULTIQC"), "hpl_test"));
    assert.equal(filtered.tasks.length, 1);
    assert.equal(filtered.tasks[0].task_id, "t3");

    const all = await jsonBody(await hpcPipelineTasks(routeCtx(), "hpl_test"));
    assert.equal(all.tasks.length, 3);

    const missing = await hpcPipelineTasks(routeCtxWithQuery("?process=NOPE"), "hpl_test");
    assert.equal(missing.status, 404);
    assert.equal((await jsonBody(missing)).code, "process_not_found");
  });

  it("tails a single task log and 404s an unknown task", async () => {
    await store.createPipeline(withTasks());
    const body = await jsonBody(await hpcPipelineTaskLog(routeCtx(), "hpl_test", "t2"));
    assert.equal(body.process, "QUANTIFY_RSEM");
    assert.equal(body.log, "rsem boom");
    assert.equal((await hpcPipelineTaskLog(routeCtx(), "hpl_test", "t_missing")).status, 404);
  });
});

describe("lineage", () => {
  it("describes one output without streaming its bytes", async () => {
    await store.createPipeline(withTasks());
    const body = await jsonBody(
      await hpcPipelineLineageOutput(routeCtxWithQuery(`?path=${encodeURIComponent(`${RESULTS}star/quant.sf`)}`), "hpl_test"),
    );
    assert.equal(body.path, `${RESULTS}star/quant.sf`);
    assert.equal(body.process, "STAR_ALIGN");
    assert.equal(body.task_id, "t1");
    assert.equal(body.content_type, "application/octet-stream");
    assert.equal(body.revision, "3.14.0");
    assert.equal(body.download_via, "files_api");
  });

  it("requires a path and refuses one outside /mnt/results/", async () => {
    await store.createPipeline(withTasks());
    const missing = await hpcPipelineLineageOutput(routeCtx(), "hpl_test");
    assert.equal(missing.status, 400);
    assert.equal((await jsonBody(missing)).code, "missing_path");

    const invalid = await hpcPipelineLineageOutput(
      routeCtxWithQuery(`?path=${encodeURIComponent("/etc/passwd")}`),
      "hpl_test",
    );
    assert.equal(invalid.status, 400);
    assert.equal((await jsonBody(invalid)).code, "invalid_path");
  });

  it("404s a path this run did not produce", async () => {
    await store.createPipeline(withTasks());
    const response = await hpcPipelineLineageOutput(
      routeCtxWithQuery(`?path=${encodeURIComponent(`${RESULTS}not-mine.txt`)}`),
      "hpl_test",
    );
    assert.equal(response.status, 404);
    assert.equal((await jsonBody(response)).code, "output_not_found");
  });

  it("lists every output, optionally per process", async () => {
    await store.createPipeline(withTasks());
    const all = await jsonBody(await hpcPipelineLineageOutputs(routeCtx(), "hpl_test"));
    assert.equal(all.outputs.length, 1);
    assert.equal(all.outputs[0].process, "STAR_ALIGN");

    const none = await hpcPipelineLineageOutputs(routeCtxWithQuery("?process=MULTIQC"), "hpl_test");
    assert.equal((await jsonBody(none)).outputs.length, 0);
    assert.equal((await hpcPipelineLineageOutputs(routeCtxWithQuery("?process=NOPE"), "hpl_test")).status, 404);
  });
});

describe("content types", () => {
  it("maps the artifact types a pipeline actually emits", () => {
    assert.equal(contentTypeFor("multiqc_report.html"), "text/html; charset=utf-8");
    assert.equal(contentTypeFor("quant.sf"), "application/octet-stream");
    assert.equal(contentTypeFor("counts.tsv"), "text/tab-separated-values; charset=utf-8");
    assert.equal(contentTypeFor("matrix.h5ad"), "application/x-hdf5");
    assert.equal(contentTypeFor("model.pdb"), "chemical/x-pdb");
    assert.equal(contentTypeFor("report.pdf"), "application/pdf");
  });
});
