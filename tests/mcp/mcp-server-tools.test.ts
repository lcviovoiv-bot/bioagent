/**
 * All twelve tools, called the way a client would call them, against a stub
 * upstream. The assertions are about the *request* the tool makes as much as the
 * result: parity here means "send_message hits the same `/v1` resource the public
 * API client would", not merely "returns something".
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createForwarder, type FetchLike } from "../../services/mcp-server/src/forward";
import { callTool, type ToolCallDeps } from "../../services/mcp-server/src/tools";
import { configFromEnv } from "../../services/mcp-server/src/config";

const config = configFromEnv({
  MCP_ISSUER: "http://127.0.0.1:43128",
  BIOAGENT_API_BASE_URL: "http://upstream.invalid",
  BIOAGENT_MCP_UPSTREAM_TOKEN: "svc-token",
  BIOAGENT_WEB_BASE_URL: "https://bioagent.test",
});

type Recorded = { method: string; url: string; body: unknown; headers: Record<string, string> };

function stub(routes: Array<{ match: RegExp; method: string; status?: number; body: unknown }>): {
  fetchImpl: FetchLike;
  calls: Recorded[];
} {
  const calls: Recorded[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const raw = typeof init?.body === "string" ? init.body : "";
    calls.push({ method, url: input, body: raw ? (JSON.parse(raw) as unknown) : null, headers });
    const route = routes.find((candidate) => candidate.method === method && candidate.match.test(input));
    if (!route) return new Response(JSON.stringify({ error: "no_stub", url: input }), { status: 404 });
    return new Response(JSON.stringify(route.body), { status: route.status ?? 200 });
  };
  return { fetchImpl, calls };
}

function deps(fetchImpl: FetchLike, extra: Partial<ToolCallDeps> = {}): ToolCallDeps {
  return {
    forwarder: createForwarder(config, fetchImpl),
    config,
    context: { subject: "user_7", orgId: "org_9", workspaceId: "wrkspc_2" },
    ...extra,
  };
}

describe("MCP tools → BioAgent /api/v1", () => {
  it("start_new_task creates the task then sends the first message", async () => {
    const { fetchImpl, calls } = stub([
      { match: /\/api\/v1\/experimental\/tasks$/, method: "POST", body: { id: "tsk_1" } },
      { match: /\/api\/v1\/experimental\/tasks\/tsk_1\/messages$/, method: "POST", body: { id: "msg_1", status: "running" } },
    ]);
    const result = await callTool("start_new_task", { project_id: "prj_1", message: "analyze this", file_ids: ["fil_1"] }, deps(fetchImpl));

    assert.equal(calls.length, 2);
    assert.equal(calls[0].method, "POST");
    assert.match(calls[0].url, /\/api\/v1\/experimental\/tasks$/);
    assert.deepEqual(calls[0].body, { project_id: "prj_1", metadata: { source: "mcp" } });
    assert.match(calls[1].url, /\/tasks\/tsk_1\/messages$/);
    assert.deepEqual(calls[1].body, { message: "analyze this", file_ids: ["fil_1"] });

    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent.task_id, "tsk_1");
    assert.equal(result.structuredContent.message_id, "msg_1");
    assert.equal(result.structuredContent.url, "https://bioagent.test/projects/prj_1/tasks/tsk_1");
  });

  it("forwards the caller's tenant on every request", async () => {
    const { fetchImpl, calls } = stub([{ match: /\/api\/v1\/projects$/, method: "GET", body: { items: [] } }]);
    await callTool("list_projects", {}, deps(fetchImpl));
    assert.equal(calls[0].headers.authorization, "Bearer svc-token");
    assert.equal(calls[0].headers["x-bioagent-subject"], "user_7");
    assert.equal(calls[0].headers["x-bioagent-org-id"], "org_9");
    assert.equal(calls[0].headers["x-bioagent-workspace-id"], "wrkspc_2");
  });

  it("send_message posts to the task's message resource", async () => {
    const { fetchImpl, calls } = stub([
      { match: /\/tasks\/tsk_9\/messages$/, method: "POST", body: { id: "msg_9", status: "running" } },
    ]);
    const result = await callTool("send_message", { task_id: "tsk_9", message: "follow up", file_ids: ["fil_2"] }, deps(fetchImpl));
    assert.deepEqual(calls[0].body, { message: "follow up", file_ids: ["fil_2"] });
    assert.equal(result.structuredContent.message_id, "msg_9");
    assert.equal(result.structuredContent.task_id, "tsk_9");
  });

  it("list_tasks passes paging through the query string", async () => {
    const { fetchImpl, calls } = stub([
      { match: /\/api\/v1\/experimental\/tasks\?/, method: "GET", body: { items: [{ id: "tsk_1" }], has_more: false } },
    ]);
    const result = await callTool("list_tasks", { project_id: "prj_1", limit: 5, before_id: "tsk_9" }, deps(fetchImpl));
    const url = new URL(calls[0].url);
    assert.equal(url.searchParams.get("project_id"), "prj_1");
    assert.equal(url.searchParams.get("limit"), "5");
    assert.equal(url.searchParams.get("before_id"), "tsk_9");
    assert.equal(result.structuredContent.tasks.length, 1);
  });

  it("request_review POSTs the review resource", async () => {
    const { fetchImpl, calls } = stub([{ match: /\/tasks\/tsk_1\/review$/, method: "POST", body: { status: "queued" } }]);
    const result = await callTool("request_review", { task_id: "tsk_1" }, deps(fetchImpl));
    assert.equal(calls[0].method, "POST");
    assert.equal(result.structuredContent.type, "review_requested");
    assert.equal(result.structuredContent.status, "queued");
  });

  it("list_result_files reads the results collection", async () => {
    const { fetchImpl, calls } = stub([
      { match: /\/tasks\/tsk_1\/results$/, method: "GET", body: { items: [{ id: "res_1", name: "de.csv" }] } },
    ]);
    const result = await callTool("list_result_files", { task_id: "tsk_1" }, deps(fetchImpl));
    assert.match(calls[0].url, /\/api\/v1\/experimental\/tasks\/tsk_1\/results$/);
    assert.equal(result.structuredContent.files.length, 1);
  });

  it("upload_file creates the file then finalizes it", async () => {
    const content = "gene,n\nA,1\n";
    const bytes = Buffer.byteLength(content, "utf8");
    const { fetchImpl, calls } = stub([
      { match: /\/api\/v1\/experimental\/files$/, method: "POST", body: { id: "fil_3", finalized: false } },
      { match: /\/files\/fil_3\/finalize$/, method: "POST", body: { id: "fil_3", finalized: true } },
    ]);
    const result = await callTool("upload_file", { project_id: "prj_1", filename: "counts.csv", content }, deps(fetchImpl));
    assert.equal(calls.length, 2);
    assert.deepEqual(Object.keys(calls[0].body as Record<string, unknown>).sort(), ["content", "filename", "mime_type", "project_id", "size"]);
    assert.equal((calls[0].body as { size: number }).size, bytes);
    assert.equal(result.structuredContent.file_id, "fil_3");
    assert.equal(result.structuredContent.bytes, bytes);
  });

  it("list_files reads the files collection", async () => {
    const { fetchImpl } = stub([{ match: /\/api\/v1\/experimental\/files\?/, method: "GET", body: { items: [{ id: "fil_1" }, { id: "fil_2" }] } }]);
    const result = await callTool("list_files", { project_id: "prj_1" }, deps(fetchImpl));
    assert.equal(result.structuredContent.files.length, 2);
  });

  it("create_project returns the new project id and a web url", async () => {
    const { fetchImpl, calls } = stub([{ match: /\/api\/v1\/projects$/, method: "POST", body: { id: "prj_new", name: "BRCA1" } }]);
    const result = await callTool("create_project", { name: "BRCA1", description: "variant triage" }, deps(fetchImpl));
    assert.deepEqual(calls[0].body, { name: "BRCA1", description: "variant triage" });
    assert.equal(result.structuredContent.project_id, "prj_new");
    assert.equal(result.structuredContent.url, "https://bioagent.test/projects/prj_new");
  });

  it("list_projects lists projects", async () => {
    const { fetchImpl } = stub([{ match: /\/api\/v1\/projects\?/, method: "GET", body: { items: [{ id: "prj_1" }], has_more: true } }]);
    const result = await callTool("list_projects", { limit: 1 }, deps(fetchImpl));
    assert.equal(result.structuredContent.has_more, true);
  });

  it("list_workspaces hits the internal organization endpoint", async () => {
    const { fetchImpl, calls } = stub([{ match: /\/api\/organizations$/, method: "GET", body: { items: [{ id: "org_1" }] } }]);
    const result = await callTool("list_workspaces", {}, deps(fetchImpl));
    assert.equal(calls[0].url, "http://upstream.invalid/api/organizations");
    assert.equal(calls[0].headers["x-bioagent-internal"], "1");
    assert.equal(result.structuredContent.workspaces.length, 1);
  });

  it("switch_workspace activates the organization", async () => {
    const { fetchImpl, calls } = stub([{ match: /\/api\/organizations\/active$/, method: "POST", body: { ok: true } }]);
    const result = await callTool("switch_workspace", { workspace_id: "wrkspc_3" }, deps(fetchImpl));
    assert.deepEqual(calls[0].body, { organizationId: "wrkspc_3", workspace_id: "wrkspc_3" });
    assert.equal(result.structuredContent.workspace_id, "wrkspc_3");
  });

  it("wait_for_next_update returns as soon as new blocks appear", async () => {
    let polls = 0;
    const fetchImpl: FetchLike = async () => {
      polls += 1;
      const blocks = polls < 2 ? [] : [{ index: 0 }, { index: 1 }];
      return new Response(JSON.stringify({ id: "tsk_1", status: "running", blocks }), { status: 200 });
    };
    let clock = 0;
    const result = await callTool(
      "wait_for_next_update",
      { task_id: "tsk_1", since_block_index: 0, max_wait_seconds: 10 },
      deps(fetchImpl, { now: () => clock, sleep: async (ms) => { clock += ms; } }),
    );
    assert.equal(result.structuredContent.has_update, true);
    assert.equal(result.structuredContent.next_block_index, 2);
    assert.equal(result.structuredContent.timed_out, false);
    assert.equal(polls, 2);
  });

  it("wait_for_next_update stops at the deadline and tells the client to hand off", async () => {
    const fetchImpl: FetchLike = async () => new Response(JSON.stringify({ id: "tsk_1", status: "running", blocks: [] }), { status: 200 });
    let clock = 0;
    const result = await callTool(
      "wait_for_next_update",
      { task_id: "tsk_1", since_block_index: 0, max_wait_seconds: 2 },
      deps(fetchImpl, { now: () => clock, sleep: async (ms) => { clock += ms; } }),
    );
    assert.equal(result.structuredContent.timed_out, true);
    assert.equal(result.structuredContent.status, "running");
    assert.match(String(result.structuredContent.note), /still running/i);
  });

  it("stops polling a task that reached a terminal state", async () => {
    const fetchImpl: FetchLike = async () => new Response(JSON.stringify({ id: "tsk_1", status: "succeeded", blocks: [] }), { status: 200 });
    let clock = 0;
    const result = await callTool(
      "wait_for_next_update",
      { task_id: "tsk_1", max_wait_seconds: 60 },
      deps(fetchImpl, { now: () => clock, sleep: async (ms) => { clock += ms; } }),
    );
    assert.equal(result.structuredContent.timed_out, false);
    assert.match(String(result.structuredContent.note), /finished with status succeeded/);
  });

  it("rejects a call that omits a required argument", async () => {
    const { fetchImpl, calls } = stub([]);
    const result = await callTool("send_message", { message: "no task id" }, deps(fetchImpl));
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error, "invalid_arguments");
    assert.match(String(result.structuredContent.note), /task_id: required/);
    assert.equal(calls.length, 0);
  });

  it("rejects an unknown tool and an unknown enum value", async () => {
    const { fetchImpl } = stub([]);
    const unknown = await callTool("delete_everything", {}, deps(fetchImpl));
    assert.equal(unknown.structuredContent.error, "unknown_tool");

    const badEnum = await callTool("create_project", { name: "x", metadata: 5 }, deps(fetchImpl));
    assert.equal(badEnum.isError, true);
  });

  it("maps an upstream 404 to a tool error instead of an empty success", async () => {
    const { fetchImpl } = stub([{ match: /\/results$/, method: "GET", status: 404, body: { error: "task_not_found" } }]);
    const result = await callTool("list_result_files", { task_id: "tsk_missing" }, deps(fetchImpl));
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error, "not_found");
  });

  it("reports a timeout as 504 rather than hanging", async () => {
    const fetchImpl: FetchLike = async (_input, init) => {
      const signal = init?.signal;
      return await new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
      });
    };
    const slowConfig = { ...config, upstreamTimeoutMs: 20 };
    const result = await callTool("list_projects", {}, {
      forwarder: createForwarder(slowConfig, fetchImpl),
      config: slowConfig,
      context: { subject: "user_7", orgId: "", workspaceId: "" },
    });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error, "upstream_timeout");
  });
});
