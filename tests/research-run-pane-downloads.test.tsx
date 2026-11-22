import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import React from "react";

/**
 * WB4A — ResearchRunPane report / ZIP wiring and download lifecycle.
 *
 * Layer 1 (source gate): the page's old manual SSE loop is GONE — no
 * createRuntimeFrameParser, no hand-rolled `/events?after=` fetch — and the
 * only event subscription is the WB5A hook via <RunTimeline/>.
 *
 * Layer 2 (real React lifecycle in jsdom, fixed jsdom@27 from the authorized
 * external deps dir + repo react-dom): the real pane mounts against a routed
 * fake fetch. Pinned behaviours: the ZIP carries the selected artifact ids and
 * #244 error bodies surface as readable copy (409/413/400/404 — never a fake
 * success); the report opens from the HTML API and shows its 404; switching
 * runs (or unmounting) aborts in-flight downloads, discards the stale response
 * WITHOUT creating an objectURL, and revokes every URL created so far.
 */
const PANE_SRC = readFileSync("src/components/workbench/ResearchRunPane.tsx", "utf8");

describe("WB4A source gate: single event subscription, no legacy SSE loop", () => {
  it("the old parser/reconnect path is deleted", () => {
    assert.equal(PANE_SRC.includes("createRuntimeFrameParser"), false, "legacy parser must be gone");
    assert.equal(PANE_SRC.includes("events?after="), false, "no hand-rolled cursor fetch loop");
    assert.equal(PANE_SRC.includes("runtime-client"), false, "the runtime-client import is gone with the loop");
  });
  it("the WB5A subscription is the only event source", () => {
    assert.ok(PANE_SRC.includes("useRunEvents"));
    assert.ok(PANE_SRC.includes("<RunTimeline"));
  });
  it("downloads route through the existing contracts with visible server errors", () => {
    assert.ok(PANE_SRC.includes("/artifacts/archive?ids="));
    assert.ok(PANE_SRC.includes("/report?format=html"));
    assert.ok(PANE_SRC.includes("revokeObjectURL"));
    assert.ok(PANE_SRC.includes("activeRunRef"));
  });
  it("failure copy comes from the one registry — no second table in this pane (W3)", () => {
    assert.equal(PANE_SRC.includes("ARCHIVE_ERROR_COPY"), false, "the archive copy table is gone");
    assert.equal(PANE_SRC.includes("RUN_ERROR_COPY"), false, "the run copy table is gone");
    assert.ok(PANE_SRC.includes("describeError"), "copy is resolved through the registry");
    assert.ok(PANE_SRC.includes("<RunFailureNotice"), "the persisted errorCode renders as a notice");
  });
});

type Detail = {
  run: { id: string; status: string; planId: string | null; errorCode?: string | null };
  revisions: unknown[];
  lastEventSeq: number;
  artifacts: { id: string; name: string; sha256: string; sizeBytes: string }[];
};

function detailFor(runId: string, artifacts: Detail["artifacts"]): Detail {
  return { run: { id: runId, status: "completed", planId: null }, revisions: [], lastEventSeq: 3, artifacts };
}

describe("WB4A ResearchRunPane downloads (jsdom real mount)", () => {
  let ReactDOMClient: typeof import("react-dom/client");
  let act: typeof import("react").act;
  let dom: import("jsdom").JSDOM;
  const fetchLog: { url: string; signal: AbortSignal }[] = [];
  const objectUrls: { url: string; revoked: boolean }[] = [];
  const clickedAnchors: HTMLAnchorElement[] = [];
  let routes: (url: string) => Response | Promise<Response> = () => new Response("{}", { status: 404 });

  const ARTIFACTS_A = [
    { id: "art-1", name: "report.html", sha256: "a".repeat(64), sizeBytes: "128" },
    { id: "art-2", name: "counts.tsv", sha256: "b".repeat(64), sizeBytes: "2048" },
  ];

  function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }

  function sse(runId: string): Response {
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
    const requireExt = createRequire(resolve(process.env.BIOMNI_TEST_DEPS_DIR || process.cwd(), "package.json"));
    const { JSDOM } = requireExt("jsdom") as typeof import("jsdom");
    dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
      url: "http://localhost/workbench/research",
      pretendToBeVisual: true, // provides requestAnimationFrame for next/link's observers
    });
    const g = globalThis as Record<string, unknown>;
    g.window = dom.window;
    g.document = dom.window.document;
    Object.defineProperty(g, "navigator", { configurable: true, writable: true, value: dom.window.navigator });
    g.HTMLElement = dom.window.HTMLElement;
    g.self = dom.window; // next/link's use-interstruction reaches for `self`
    g.localStorage = dom.window.localStorage; // authHeaders() reads the session
    g.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
    g.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
    g.IS_REACT_ACT_ENVIRONMENT = true;
    // The component calls the bare global URL.createObjectURL — in this Node
    // process that is Node's URL class, not the jsdom window's.
    (globalThis as unknown as { URL: { createObjectURL: typeof URL.createObjectURL; revokeObjectURL: typeof URL.revokeObjectURL } }).URL.createObjectURL = (blob: Blob) => {
      const url = `blob:mock-${objectUrls.length}`;
      objectUrls.push({ url, revoked: false });
      void blob;
      return url;
    };
    (globalThis as unknown as { URL: { revokeObjectURL: typeof URL.revokeObjectURL } }).URL.revokeObjectURL = (url: string) => {
      const entry = objectUrls.find((candidate) => candidate.url === url);
      if (entry) entry.revoked = true;
    };
    dom.window.HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clickedAnchors.push(this);
    };
    (globalThis as { fetch: typeof fetch }).fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const signal = (init?.signal as AbortSignal) ?? new AbortController().signal;
      fetchLog.push({ url, signal });
      return Promise.resolve(routes(url));
    }) as typeof fetch;
    ReactDOMClient = await import("react-dom/client");
    act = (await import("react")).act;
  });

  after(() => {
    // jsdom keeps the browser download URL cleanup timers alive until its window closes.
    dom?.window.close();
    const g = globalThis as Record<string, unknown>;
    delete g.window;
    delete g.document;
    delete g.navigator;
    delete g.HTMLElement;
    delete g.self;
    delete g.localStorage;
    delete g.requestAnimationFrame;
    delete g.cancelAnimationFrame;
  });

  function installDefaultRoutes(detailA: Detail = detailFor("run-a", ARTIFACTS_A)) {
    routes = (url) => {
      if (url.includes("/api/projects")) return json({ project: { id: "p1" }, plans: [] });
      if (url.includes("/api/agent-runs?")) return json({ runs: [detailA.run] });
      if (url.includes(`/api/agent-runs/run-a`) && url.endsWith("/run-a")) return json(detailA);
      if (url.includes("/api/agent-runs/run-a") && !url.includes("artifacts") && !url.includes("report") && !url.includes("events")) return json(detailA);
      if (url.includes("/events")) return sse("run-a");
      if (url.includes("/report")) return new Response("<html>报告</html>", { status: 200, headers: { "content-type": "text/html" } });
      if (url.includes("/artifacts/archive")) return new Response("zip-bytes", { status: 200, headers: { "content-type": "application/zip" } });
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
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    return { container, root };
  }

  /** Click a run in the history list so the pane loads its detail + events. */
  async function selectRun(container: HTMLElement, runText: string): Promise<void> {
    await act(async () => {
      const entry = [...container.querySelectorAll("button")].find(
        (button) => button.textContent?.includes(runText) && button.closest("aside") !== null,
      ) as HTMLButtonElement | undefined;
      if (!entry) throw new Error(`run entry not found: ${runText}`);
      entry.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

  it("mounts, subscribes exactly once for events, and renders artifacts with selection", async () => {
    installDefaultRoutes();
    fetchLog.length = 0;
    const { container, root } = await mountPane();
    await selectRun(container, "run-a");
    const eventFetches = fetchLog.filter((call) => call.url.includes("/events"));
    assert.equal(eventFetches.length, 1, "exactly one SSE subscription (the WB5A hook)");
    assert.ok(container.textContent?.includes("成果清单"));
    assert.ok(container.querySelector('[aria-label="选择 report.html"]'));

    // Select both artifacts, download the ZIP.
    fetchLog.length = 0;
    clickedAnchors.length = 0;
    await act(async () => {
      (container.querySelector('[aria-label="选择 report.html"]') as HTMLInputElement).click();
      (container.querySelector('[aria-label="选择 counts.tsv"]') as HTMLInputElement).click();
    });
    await act(async () => {
      ( [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("打包下载所选")) as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    const zipCall = fetchLog.find((call) => call.url.includes("/artifacts/archive"));
    assert.ok(zipCall?.url.includes("ids=art-1%2Cart-2"), "the archive request carries the selected ids");
    assert.equal(objectUrls.length, 1, "a blob URL was created for the zip");
    assert.equal(clickedAnchors.length, 1);
    assert.match(clickedAnchors[0].download, /^artifacts-.*\.zip$/);
    assert.ok(!container.textContent?.includes("失败"), "no error on the happy path");
    await act(async () => {
      root.unmount();
    });
  });

  it("surfaces #244 error bodies as readable copy and never fakes success", async () => {
    for (const [status, body, expected] of [
      [409, { error: "artifact_integrity_check_failed" }, "完整性校验失败"],
      [413, { error: "archive_too_large" }, "打包上限"],
      [400, { error: "archive_too_many_items" }, "数量超过"],
      [404, { error: "artifact_not_found" }, "无权访问"],
    ] as const) {
      installDefaultRoutes();
      const base = routes;
      routes = (url) =>
        url.includes("/artifacts/archive") ? json(body, status) : base(url);
      objectUrls.length = 0;
      const { container, root } = await mountPane();
      await selectRun(container, "run-a");
      await act(async () => {
        (container.querySelector('[aria-label="选择 report.html"]') as HTMLInputElement).click();
      });
      await act(async () => {
        ( [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("打包下载所选")) as HTMLButtonElement).click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      assert.ok(container.textContent?.includes(expected), `error copy visible for ${status}`);
      assert.equal(objectUrls.length, 0, `no blob URL created for a ${status} failure`);
      await act(async () => {
        root.unmount();
      });
    }
  });

  it("report opens from the HTML API; its 404 is visible", async () => {
    installDefaultRoutes();
    const { container, root } = await mountPane();
    await selectRun(container, "run-a");
    clickedAnchors.length = 0;
    await act(async () => {
      ( [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("查看报告")) as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.ok(fetchLog.some((call) => call.url.includes("/report?format=html")));
    assert.equal(clickedAnchors.length, 1);
    assert.equal(clickedAnchors[0].target, "_blank", "the HTML report opens inline in a new tab");
    await act(async () => {
      root.unmount();
    });

    installDefaultRoutes();
    const base = routes; routes = (url) => (url.includes("/report") ? json({ error: "run_not_found" }, 404) : base(url));
    const second = await mountPane();
    await selectRun(second.container, "run-a");
    await act(async () => {
      ( [...second.container.querySelectorAll("button")].find((b) => b.textContent?.includes("查看报告")) as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.ok(second.container.textContent?.includes("运行不存在") || second.container.textContent?.includes("HTTP 404"), "the report 404 is visible");
    await act(async () => {
      second.root.unmount();
    });
  });

  it("switching runs aborts the in-flight download and discards its response without a blob URL", async () => {
    const detailB = detailFor("run-b", []);
    let releaseArchive: ((response: Response) => void) | null = null;
    installDefaultRoutes();
    routes = (url) => {
      if (url.includes("/api/projects")) return json({ project: { id: "p1" }, plans: [] });
      if (url.includes("/api/agent-runs?")) return json({ runs: [detailFor("run-a", ARTIFACTS_A).run, detailB.run] });
      if (url.includes("/api/agent-runs/run-b") && !url.includes("artifacts") && !url.includes("report") && !url.includes("events")) return json(detailB);
      if (url.includes("/api/agent-runs/run-a") && !url.includes("artifacts") && !url.includes("report") && !url.includes("events")) return json(detailFor("run-a", ARTIFACTS_A));
      if (url.includes("/events")) return url.includes("run-b") ? sse("run-b") : sse("run-a");
      if (url.includes("/artifacts/archive")) {
        return new Promise<Response>((resolve) => {
          releaseArchive = (response) => resolve(response);
        });
      }
      return json({ error: "unexpected_route" }, 500);
    };
    objectUrls.length = 0;
    const { container, root } = await mountPane();
    await selectRun(container, "run-a");
    await act(async () => {
      (container.querySelector('[aria-label="选择 report.html"]') as HTMLInputElement).click();
    });
    fetchLog.length = 0;
    await act(async () => {
      ( [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("打包下载所选")) as HTMLButtonElement).click();
    });
    const zipSignal = fetchLog.find((call) => call.url.includes("/artifacts/archive"))?.signal;
    // Switch to run B while the ZIP for run A is still in flight.
    await act(async () => {
      ( [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("run-b")) as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.ok(zipSignal?.aborted, "the stale download was aborted on run switch");
    releaseArchive?.(new Response("late-zip", { status: 200 }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.equal(objectUrls.filter((entry) => !entry.revoked).length, 0, "no live blob URL from the stale response");
    assert.ok(!container.textContent?.includes("打包中"), "the download state was cleared");
    await act(async () => {
      root.unmount();
    });
  });

  it("unmounting revokes every object URL created so far", async () => {
    installDefaultRoutes();
    objectUrls.length = 0;
    const { container, root } = await mountPane();
    await selectRun(container, "run-a");
    await act(async () => {
      (container.querySelector('[aria-label="选择 report.html"]') as HTMLInputElement).click();
    });
    await act(async () => {
      ( [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("打包下载所选")) as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.equal(objectUrls.length, 1);
    assert.equal(objectUrls[0].revoked, false);
    await act(async () => {
      root.unmount();
    });
    assert.equal(objectUrls[0].revoked, true, "unmount released the blob URL");
  });
});
