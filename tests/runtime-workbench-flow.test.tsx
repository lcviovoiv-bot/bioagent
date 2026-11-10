import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import React from "react";
import {
  RuntimeClient,
  normalizeRuntimeError,
  RUNTIME_ERROR_COPY,
  type RuntimeClientError,
} from "../src/lib/agent/runtime-client";

/**
 * WB2S — the workbench approval-to-terminal closed loop, on one shared contract.
 *
 * Part 1 (framework-free): `normalizeRuntimeError` turns every non-2xx into a
 * typed, readable outcome. 409 conflict / 503 blocked (A1 not released) /
 * unknown-status all surface; an empty or binary error body is still an error,
 * never a fabricated success.
 *
 * Part 2 (framework-free): `RuntimeClient` walks the full lifecycle against a
 * routed fake fetch — create → review → approve → cancel → terminal report and
 * ZIP — reusing the real agent-runs route shapes, and never resolves a non-2xx.
 *
 * Part 3 (run isolation): a switched/aborted download never resolves, so a late
 * response for the previous run cannot surface as this run's data.
 *
 * Part 4 (source gate): the chat workbench never reaches `/api/agent-runs` or
 * `/approve` — chatting cannot auto-charge or auto-start; approval is a
 * separate, explicit action owned by the run pane.
 *
 * Part 5 (real React mount in jsdom): the real ResearchRunPane surfaces the
 * readable 409/503 copy for approve/create and reaches terminal on cancel.
 */

const WORKBENCH_TASK_DIR = new URL("../src/components/workbench/biomni/task/", import.meta.url);
/** B1-0: the workbench is split into task/*.tsx; the gate reads the whole tree. */
function workbenchSource(): string {
  const taskFiles = readdirSync(fileURLToPath(WORKBENCH_TASK_DIR))
    .filter((name) => name.endsWith(".tsx"))
    .sort();
  return [
    readFileSync("src/components/workbench/biomni/BiomniWorkbench.tsx", "utf8"),
    ...taskFiles.map((name) => readFileSync("src/components/workbench/biomni/task/" + name, "utf8")),
  ].join("\n");
}
const BIOMNI_SRC = workbenchSource();
const PANE_SRC = readFileSync("src/components/workbench/ResearchRunPane.tsx", "utf8");

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("WB2S Part 1: normalizeRuntimeError never fakes success", () => {
  it("maps known server codes to typed, readable errors", () => {
    const budget = normalizeRuntimeError(409, { error: "budget_mismatch" });
    assert.equal(budget.kind, "conflict");
    assert.equal(budget.status, 409);
    assert.equal(budget.serverCode, "budget_mismatch");
    assert.ok(budget.message.includes("预算与冻结快照不一致"), "409 copy is human-readable");

    const blocked = normalizeRuntimeError(503, { error: "a1_adapter_unconfigured" });
    assert.equal(blocked.kind, "unavailable");
    assert.equal(blocked.status, 503);
    assert.ok(blocked.message.includes("A1"), "503 A1-blocked copy is human-readable");

    const unknown = normalizeRuntimeError(418, {});
    assert.equal(unknown.kind, "unknown");
    assert.equal(unknown.status, 418);
    assert.ok(unknown.message.includes("418"), "unknown status still surfaces as an error");
  });

  it("an empty or binary error body is still an error, not a success", () => {
    const empty = normalizeRuntimeError(503, undefined);
    assert.equal(empty.kind, "unavailable");
    assert.ok(empty.message.length > 0);

    const rawCode = normalizeRuntimeError(409, { error: "some_new_code" });
    assert.equal(rawCode.kind, "conflict");
    assert.equal(rawCode.message, "some_new_code", "an unmapped code stays visible verbatim");
  });

  it("every mapped code resolves to a non-empty readable string", () => {
    for (const [code, copy] of Object.entries(RUNTIME_ERROR_COPY)) {
      assert.ok(copy.trim().length > 0, `${code} copy must not be empty`);
    }
  });
});

describe("WB2S Part 2: RuntimeClient walks create → approve → cancel → terminal", () => {
  const RUN_A = { id: "run-a", status: "waiting_for_approval", planId: "plan-1", errorCode: null };
  const BUDGET = { cpuSeconds: 60, memoryMb: 1024, maxToolCalls: 12, maxCostFen: 0 };
  const REVISION = { revision: 1, status: "awaiting_approval", inputHash: "h".repeat(64), budgetJson: JSON.stringify(BUDGET), planJson: JSON.stringify({ planId: "plan-1", pipelineId: "biogenius-v1", params: {}, cpus: 1, memMb: 1024, timeSec: 60, sampleCount: 1 }) };

  function clientFor(routes: (url: string, init?: RequestInit) => Response | Promise<Response>) {
    const fetchImpl: typeof fetch = (input, init) => {
      const url = String(input);
      return Promise.resolve(routes(url, init));
    };
    return new RuntimeClient({ fetchImpl });
  }

  it("create → detail (awaiting review) → approve (queued) → cancel (cancelled)", async () => {
    let status = "waiting_for_approval";
    let revisionStatus = "awaiting_approval";
    const calls: string[] = [];
    const client = clientFor((url, init) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/api/agent-runs") && init?.method === "POST") return json({ run: { ...RUN_A, status: "waiting_for_approval" } }, 201);
      if (url.endsWith("/approve")) return json({ run: { ...RUN_A, status: "queued" }, revision: 1 });
      if (url.endsWith("/cancel")) {
        status = "cancelled"; revisionStatus = "cancelled";
        return json({ run: { ...RUN_A, status: "cancelled" } });
      }
      if (url.endsWith(`/api/agent-runs/${RUN_A.id}`)) {
        return json({ run: { ...RUN_A, status }, revisions: [{ ...REVISION, status: revisionStatus }], lastEventSeq: 3, artifacts: [] });
      }
      return json({ error: "unexpected_route" }, 500);
    });

    const created = await client.createRun({ projectId: "p1", planId: "plan-1", idempotencyKey: "key-00000001" });
    assert.equal(created.run.status, "waiting_for_approval", "create lands on waiting_for_approval, not a started run");

    const detail = await client.getRunDetail(RUN_A.id);
    assert.equal(detail.run.status, "waiting_for_approval");
    assert.equal(detail.revisions[0].status, "awaiting_approval");

    const approved = await client.approveRevision(RUN_A.id, 1, { inputHash: "h".repeat(64), budget: BUDGET });
    assert.equal(approved.run.status, "queued", "explicit approval is the only transition to queued");

    const cancelled = await client.cancelRun(RUN_A.id);
    assert.equal(cancelled.run.status, "cancelled", "cancel reaches a terminal state");

    assert.ok(calls.some((c) => c.startsWith("POST ") && c.endsWith("/approve")), "approve hit the real route");
    assert.ok(calls.some((c) => c.startsWith("POST ") && c.endsWith("/cancel")), "cancel hit the real route");
  });

  it("a 409/503 on approve surfaces as a typed error, not a queued run", async () => {
    const conflict = clientFor((url) => (url.endsWith("/approve") ? json({ error: "budget_mismatch" }, 409) : json({}, 404)));
    await assert.rejects(
      () => conflict.approveRevision(RUN_A.id, 1, { inputHash: "h".repeat(64), budget: BUDGET }),
      (err: RuntimeClientError) => err.kind === "conflict" && err.status === 409 && err.message.includes("预算"),
    );

    const blocked = clientFor((url) => (url.endsWith("/approve") ? json({ error: "a1_adapter_unconfigured" }, 503) : json({}, 404)));
    await assert.rejects(
      () => blocked.approveRevision(RUN_A.id, 1, { inputHash: "h".repeat(64), budget: BUDGET }),
      (err: RuntimeClientError) => err.kind === "unavailable" && err.status === 503 && err.message.includes("A1"),
    );
  });

  it("terminal report and ZIP download only resolve on 2xx", async () => {
    const client = clientFor((url) => {
      if (url.includes("/report")) return new Response("<html>报告</html>", { status: 200, headers: { "content-type": "text/html" } });
      if (url.includes("/artifacts/archive")) return new Response("zip-bytes", { status: 200, headers: { "content-type": "application/zip" } });
      return json({ error: "unexpected_route" }, 500);
    });

    const report = await client.downloadReport(RUN_A.id, "html");
    assert.equal(await report.text(), "<html>报告</html>");

    const zip = await client.downloadArchive(RUN_A.id, ["art-1", "art-2"]);
    assert.equal(await zip.text(), "zip-bytes");

    const missing = clientFor((url) => (url.includes("/report") ? json({ error: "run_not_found" }, 404) : json({}, 404)));
    await assert.rejects(
      () => missing.downloadReport(RUN_A.id, "html"),
      (err: RuntimeClientError) => err.kind === "not_found" && err.status === 404,
    );
  });
});

describe("WB2S Part 3: run isolation — an aborted download never resolves", () => {
  it("switching runs (abort) prevents the stale response from surfacing", async () => {
    let resolved = false;
    const client = new RuntimeClient({
      fetchImpl: (input, init) => {
        const signal = init?.signal;
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => {
              const err = new Error("This operation was aborted");
              err.name = "AbortError";
              reject(err);
            },
            { once: true },
          );
          // Never resolve: the in-flight download stays pending until abort.
        });
      },
    });
    const controller = new AbortController();
    const pending = client.downloadArchive("run-a", ["art-1"], controller.signal).then((blob) => {
      resolved = true;
      return blob;
    });
    controller.abort();
    await assert.rejects(
      () => pending,
      (err) => (err as Error).name === "AbortError",
      "an aborted download must reject, never resolve a blob",
    );
    assert.equal(resolved, false, "no blob ever surfaced from the aborted download");
  });
});

describe("WB2S Part 4: source gate — chat cannot auto-charge or auto-start", () => {
  it("the chat workbench never reaches the run lifecycle endpoints", () => {
    assert.equal(BIOMNI_SRC.includes("/api/agent-runs"), false, "chat must not create/start a run");
    assert.equal(BIOMNI_SRC.includes("/approve"), false, "chat must not approve (charge)");
    assert.ok(BIOMNI_SRC.includes("/api/chat"), "chat only talks to the dialogue endpoint");
  });
  it("approval is an explicit, separate run-pane action", () => {
    assert.ok(PANE_SRC.includes("/approve"), "the run pane owns the explicit approve call");
    assert.ok(PANE_SRC.includes("批准此版本与预算"), "approval is behind a labelled button");
    assert.ok(PANE_SRC.includes("/cancel"), "cancel is explicit too");
  });
});

describe("WB2S Part 5: real ResearchRunPane surfaces readable run errors", () => {
  let ReactDOMClient: typeof import("react-dom/client");
  let act: typeof import("react").act;
  let dom: import("jsdom").JSDOM;
  let routes: (url: string, init?: RequestInit) => Response | Promise<Response> = () => json({}, 404);

  const BUDGET = { cpuSeconds: 60, memoryMb: 1024, maxToolCalls: 12, maxCostFen: 0 };
  const REVISION = { revision: 1, status: "awaiting_approval", inputHash: "h".repeat(64), budgetJson: JSON.stringify(BUDGET), planJson: JSON.stringify({ planId: "plan-1", pipelineId: "biogenius-v1", params: {}, cpus: 1, memMb: 1024, timeSec: 60, sampleCount: 1 }) };

  function detail(status: string) {
    return { run: { id: "run-a", status, planId: "plan-1", errorCode: null }, revisions: status === "waiting_for_approval" ? [REVISION] : [], lastEventSeq: 2, artifacts: [] };
  }

  function sse(): Response {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`id: 1\nevent: progress\ndata: {"step":1}\n\n`));
        controller.enqueue(encoder.encode(`id: 2\nevent: completed\ndata: {"ok":true}\n\n`));
        controller.close();
      },
    });
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  }

  before(async () => {
    const requireExt = createRequire(resolve(process.env.BIOGENIUS_TEST_DEPS_DIR || process.cwd(), "package.json"));
    const { JSDOM } = requireExt("jsdom") as typeof import("jsdom");
    dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", { url: "http://localhost/workbench/research", pretendToBeVisual: true });
    const g = globalThis as Record<string, unknown>;
    g.window = dom.window;
    g.document = dom.window.document;
    Object.defineProperty(g, "navigator", { configurable: true, writable: true, value: dom.window.navigator });
    g.HTMLElement = dom.window.HTMLElement;
    g.self = dom.window;
    g.localStorage = dom.window.localStorage;
    g.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
    g.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
    g.IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as { fetch: typeof fetch }).fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      return Promise.resolve(routes(String(input), init));
    }) as typeof fetch;
    ReactDOMClient = await import("react-dom/client");
    act = (await import("react")).act;
  });

  after(() => {
    const g = globalThis as Record<string, unknown>;
    delete g.window;
    delete g.document;
    delete g.navigator;
    delete g.HTMLElement;
    delete g.self;
    delete g.localStorage;
    delete g.requestAnimationFrame;
    delete g.cancelAnimationFrame;
    delete g.fetch;
  });

  function defaultRoutes(approveStatus: number, approveBody: unknown) {
    routes = (url, init) => {
      if (url.includes("/api/projects")) return json({ project: { id: "p1" }, plans: [{ id: "plan-1", pipelineId: "biogenius-v1", status: "locked" }] });
      if (url.includes("/api/agent-runs?")) return json({ runs: [detail("waiting_for_approval").run] });
      if (url.includes("/approve")) return json(approveBody, approveStatus);
      if (url.includes("/events")) return sse();
      if (url.includes("/api/agent-runs/run-a")) return json(detail("waiting_for_approval"));
      if (init?.method === "POST" && url.endsWith("/api/agent-runs")) return json({ error: "plan_requires_lock" }, 409);
      return json({ error: "unexpected_route" }, 500);
    };
  }

  async function mountPane(): Promise<{ container: HTMLElement; root: ReturnType<typeof ReactDOMClient.createRoot> }> {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = ReactDOMClient.createRoot(container);
    await act(async () => {
      root.render(React.createElement((await import("../src/components/workbench/ResearchRunPane")).ResearchRunPane));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    return { container, root };
  }

  async function selectRun(container: HTMLElement): Promise<void> {
    await act(async () => {
      const entry = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("run-a") && b.closest("aside") !== null) as HTMLButtonElement | undefined;
      if (!entry) throw new Error("run entry not found");
      entry.click();
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  }

  it("a 409 approve conflict surfaces as readable copy, not a queued run", async () => {
    defaultRoutes(409, { error: "budget_mismatch" });
    const { container, root } = await mountPane();
    await selectRun(container);
    await act(async () => {
      ([...container.querySelectorAll("button")].find((b) => b.textContent?.includes("批准此版本与预算")) as HTMLButtonElement).click();
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    assert.ok(container.textContent?.includes("预算与冻结快照不一致"), "409 conflict copy is visible");
    assert.ok(!container.textContent?.includes("已排队"), "no fabricated queued state on a 409");
    await act(async () => { root.unmount(); });
  });

  it("a 503 A1-blocked approve surfaces as blocked, not success", async () => {
    defaultRoutes(503, { error: "a1_adapter_unconfigured" });
    const { container, root } = await mountPane();
    await selectRun(container);
    await act(async () => {
      ([...container.querySelectorAll("button")].find((b) => b.textContent?.includes("批准此版本与预算")) as HTMLButtonElement).click();
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    assert.ok(container.textContent?.includes("A1 执行环境尚未放行"), "503 A1-blocked copy is visible");
    assert.ok(!container.textContent?.includes("已排队"), "no fabricated queued state on a 503");
    await act(async () => { root.unmount(); });
  });

  it("a 409 create conflict (plan not locked) surfaces as readable copy", async () => {
    defaultRoutes(409, { error: "budget_mismatch" });
    routes = (url, init) => {
      if (url.includes("/api/projects")) return json({ project: { id: "p1" }, plans: [{ id: "plan-1", pipelineId: "biogenius-v1", status: "locked" }] });
      if (url.includes("/api/agent-runs?")) return json({ runs: [] });
      if (url.includes("/events")) return sse();
      if (init?.method === "POST" && url.endsWith("/api/agent-runs")) return json({ error: "plan_requires_lock" }, 409);
      return json({ error: "unexpected_route" }, 500);
    };
    const { container, root } = await mountPane();
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await act(async () => {
      ([...container.querySelectorAll("button")].find((b) => b.textContent?.includes("建立待审核运行")) as HTMLButtonElement).click();
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    assert.ok(container.textContent?.includes("计划尚未锁定"), "409 plan_requires_lock copy is visible");
    await act(async () => { root.unmount(); });
  });

  it("cancel reaches a terminal state and removes the cancel button", async () => {
    let status = "queued";
    routes = (url, init) => {
      if (url.includes("/api/projects")) return json({ project: { id: "p1" }, plans: [] });
      if (url.includes("/api/agent-runs?")) return json({ runs: [detail("queued").run] });
      if (url.includes("/events")) return sse();
      if (url.endsWith("/cancel")) { status = "cancelled"; return json({ run: { ...detail("cancelled").run, status: "cancelled" } }); }
      if (url.includes("/api/agent-runs/run-a")) return json(detail(status));
      return json({ error: "unexpected_route" }, 500);
    };
    const { container, root } = await mountPane();
    await selectRun(container);
    await act(async () => {
      ([...container.querySelectorAll("button")].find((b) => b.textContent?.includes("取消运行")) as HTMLButtonElement).click();
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    assert.ok(container.textContent?.includes("已取消"), "terminal cancelled state is visible");
    assert.equal([...container.querySelectorAll("button")].some((b) => b.textContent?.includes("取消运行")), false, "cancel button is gone once terminal");
    await act(async () => { root.unmount(); });
  });
});
