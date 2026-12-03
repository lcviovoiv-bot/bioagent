import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

/**
 * W0 — the shared Biomni shell controls that every captured page carries:
 * search entry + Ctrl+K palette, 查看全部, 折叠面板 (width-0 collapse),
 * the project switcher and the rail's 项目/技能/流水线 controls.
 *
 * The reference is _ui_capture/pages/settings__profile.html: the same DOM is
 * present on 95 captured pages. These assertions render the real shell into
 * jsdom and click the real nodes.
 */

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/workbench",
  pretendToBeVisual: true,
});

const globals = globalThis as unknown as Record<string, unknown>;
globals.window = dom.window;
globals.document = dom.window.document;
globals.localStorage = dom.window.localStorage;
globals.HTMLElement = dom.window.HTMLElement;
globals.Element = dom.window.Element;
globals.Node = dom.window.Node;
globals.MouseEvent = dom.window.MouseEvent;
globals.KeyboardEvent = dom.window.KeyboardEvent;
globals.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globals.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globals.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
globals.IS_REACT_ACT_ENVIRONMENT = true;
globals.self = globals;
globals.requestIdleCallback = (cb: (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void) =>
  setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 0 }), 0);
globals.cancelIdleCallback = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
Object.defineProperty(globals, "navigator", { value: dom.window.navigator, configurable: true });

const { act } = React;

type ShellModule = typeof import("../src/components/workbench/biomni/BiomniShell");
type ClientModule = typeof import("react-dom/client");
type NavModule = typeof import("next/dist/shared/lib/app-router-context.shared-runtime");

let modules: { createRoot: ClientModule["createRoot"]; shell: ShellModule; nav: NavModule } | null = null;
async function loadModules() {
  if (!modules) {
    const [client, shell, nav] = await Promise.all([
      import("react-dom/client"),
      import("../src/components/workbench/biomni/BiomniShell"),
      import("next/dist/shared/lib/app-router-context.shared-runtime"),
    ]);
    modules = { createRoot: client.createRoot, shell, nav };
  }
  return modules;
}

const pushed: string[] = [];
const ROUTER = {
  push: (href: string) => pushed.push(href),
  replace: () => undefined,
  refresh: () => undefined,
  back: () => undefined,
  forward: () => undefined,
  prefetch: () => undefined,
};

const TASK = {
  id: "task_1",
  conversationId: "sess_1",
  planId: "",
  title: "Analyze gene expression data",
  status: "awaiting",
  pipelineId: "",
  createdAt: new Date().toISOString(),
};

function installFetch() {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes("/api/conversations")
      ? { tasks: [TASK] }
      : url.includes("/api/projects")
        ? { project: { id: "proj_1", name: "Quick Tasks" }, files: [] }
        : { user: { nickname: "CL", email: "cl@example.com" } };
    return {
      status: 200,
      ok: true,
      json: async () => body,
    } as unknown as Response;
  }) as typeof fetch;
}

/**
 * Roots this file has mounted. Every test unmounts explicitly, but a failing
 * assertion skips that line, and a leaked root keeps rendering into the shared
 * jsdom document — which is how one stale expectation cascaded into the two
 * suites that ran after it. `afterEach` tears down whatever is still standing.
 */
const mounted: Array<{ container: HTMLElement; root: { unmount: () => void } }> = [];

async function mountShell(useCapture = true) {
  const { createRoot, shell, nav } = await loadModules();
  const { BioAgentShell } = shell;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ container, root });
  await act(async () => {
    root.render(
      <nav.AppRouterContext.Provider value={ROUTER as never}>
        <SearchParamsContext.Provider value={new URLSearchParams(dom.window.location.search)}>
          <BioAgentShell
            activeRail="projects"
            {...(useCapture ? { capturedTasks: [TASK], capturedProjectName: "Quick Tasks" } : {})}
          >
            <div>main</div>
          </BioAgentShell>
        </SearchParamsContext.Provider>
      </nav.AppRouterContext.Provider>,
    );
  });
  return { container, root };
}

async function click(node: Element | null) {
  assert.ok(node, "control is rendered");
  await act(async () => {
    (node as HTMLElement).click();
  });
}

async function key(key: string, opts: Record<string, boolean> = {}) {
  await act(async () => {
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key, ...opts }));
  });
}

function sidebar(container: HTMLElement) {
  const el = container.querySelector<HTMLElement>("#bioagent-sidebar");
  assert.ok(el, "sidebar region renders");
  return el;
}

beforeEach(() => {
  pushed.length = 0;
  installFetch();
  window.localStorage.clear();
});

afterEach(async () => {
  for (const { container, root } of mounted.splice(0)) {
    try {
      await act(async () => root.unmount());
    } catch {
      // a root whose render already failed has nothing left to tear down
    }
    container.remove();
  }
});

describe("W0 shell: search entry and Ctrl+K palette", () => {
  it("renders the captured 搜索 Ctrl+K entry with a hover-only shortcut hint", async () => {
    const { container, root } = await mountShell();
    const bar = container.querySelector('[data-testid="sidebar-search-bar"]');
    assert.ok(bar, "captured data-testid=sidebar-search-bar is on the search entry");
    assert.equal(bar.getAttribute("aria-label"), "搜索 Ctrl+K");
    assert.match(bar.textContent ?? "", /搜索/);
    const kbd = bar.querySelector("kbd");
    assert.ok(kbd, "Ctrl+K hint renders");
    assert.equal(kbd.textContent, "Ctrl+K");
    assert.match(kbd.className, /opacity-0/);
    assert.match(kbd.className, /group-hover:opacity-100/);
    await act(async () => root.unmount());
  });

  it("opens the search palette with Ctrl+K and closes it with Escape", async () => {
    const { container, root } = await mountShell();
    assert.ok(!container.querySelector('[role="dialog"][aria-label="搜索任务"]'));

    await key("k", { ctrlKey: true });
    const dialog = container.querySelector('[role="dialog"][aria-label="搜索任务"]');
    assert.ok(dialog, "Ctrl+K opens the captured 搜索任务 palette");

    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]');
    assert.ok(input, "palette has a search input");
    await act(async () => {
      input.focus();
      input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    assert.ok(!container.querySelector('[role="dialog"][aria-label="搜索任务"]'), "Escape closes it");

    await act(async () => root.unmount());
  });

  it("clicking the sidebar search entry opens the same palette", async () => {
    const { container, root } = await mountShell();
    await click(container.querySelector('[data-testid="sidebar-search-bar"]'));
    assert.ok(container.querySelector('[role="dialog"][aria-label="搜索任务"]'));
    await act(async () => root.unmount());
  });
});

describe("W0 shell: 查看全部", () => {
  it("renders the captured 查看全部 controls and routes to the full task list", async () => {
    const { container, root } = await mountShell();
    const viewAll = [...container.querySelectorAll('button[title="查看全部"]')];
    assert.ok(viewAll.length >= 2, "tasks and drive headers both carry 查看全部");

    await click(viewAll[0]);
    // W5: 「查看全部」落到任务表，不再跳到 /new（新建任务 ≠ 看任务列表）。抓取回放
    // 的项目 id 是 "captured"，没有真实任务表可去，因此退回项目页。
    assert.deepEqual(pushed, ["/workbench/projects"], "查看全部 falls back to the project list for a captured replay");
    await act(async () => root.unmount());
  });
});

describe("W0 shell: 折叠面板", () => {
  it("collapses to a 0-width rail-only layout and expands with Ctrl+B", async () => {
    const { container, root } = await mountShell();
    const panel = sidebar(container);
    assert.equal(panel.style.width, "320px", "starts at the captured 320px width");

    const collapse = container.querySelector('button[title="收起面板"][aria-controls="bioagent-sidebar"]');
    assert.ok(collapse, "localized header button controls the sidebar");
    assert.equal(collapse.getAttribute("aria-expanded"), "true");
    assert.equal(collapse.getAttribute("aria-controls"), "bioagent-sidebar");

    await click(collapse);
    assert.equal(panel.style.width, "0px", "collapsed sidebar is width 0 — only the 60px rail remains");
    assert.equal(panel.getAttribute("data-collapsed"), "true");
    const content = panel.querySelector(".absolute.inset-0");
    assert.ok(content, "sidebar content wrapper renders");
    assert.match(content.className, /opacity-0/);
    assert.match(content.className, /pointer-events-none/);
    assert.equal(window.localStorage.getItem("bioagent.sidebar.collapsed"), null);
    assert.equal(collapse.getAttribute("aria-expanded"), "false");

    await key("b", { ctrlKey: true });
    assert.equal(panel.style.width, "320px", "Ctrl+B expands back");
    assert.equal(window.localStorage.getItem("bioagent.sidebar.collapsed"), null);
    await act(async () => root.unmount());
  });

  it("starts expanded even when a legacy collapsed preference is present", async () => {
    window.localStorage.setItem("bioagent.sidebar.collapsed", "1");
    const { container, root } = await mountShell();
    assert.equal(sidebar(container).style.width, "320px");
    await key("b", { ctrlKey: true });
    assert.equal(sidebar(container).style.width, "0px");
    await key("b", { ctrlKey: true });
    assert.equal(sidebar(container).style.width, "320px");
    await act(async () => root.unmount());
  });
});

describe("W0 shell: 选择项目 + rail", () => {
  it("renders the project combobox with its localized label and project name", async () => {
    const { container, root } = await mountShell();
    const sw = container.querySelector('[role="combobox"][aria-label="选择项目"]');
    assert.ok(sw, "project switcher is a combobox labelled 选择项目");
    assert.equal(sw.getAttribute("aria-controls"), "project-switcher-options");
    assert.equal(sw.getAttribute("aria-haspopup"), "dialog");

    const label = sw.querySelector("span.text-\\[10px\\]");
    assert.ok(label, "PROJECT eyebrow label renders");
    // The captured Lab chrome keeps this eyebrow English in both locales
    // (`messages.ts`: "zh eyebrow stays English `Project`") while the control's
    // accessible name stays Chinese — that mix is the contract, not a miss.
    assert.equal(label.textContent, "Project");
    assert.match(label.className, /uppercase/);
    assert.match(sw.textContent ?? "", /Quick Tasks/);
    await act(async () => root.unmount());
  });

  it("keeps the 项目/技能/流水线/帮助 rail controls and highlights the active one", async () => {
    const { container, root } = await mountShell();
    for (const name of ["项目", "技能", "流水线", "帮助"]) {
      assert.ok(container.querySelector(`button[aria-label="${name}"]`), "rail control " + name);
    }
    const active = container.querySelector('button[aria-label="项目"]');
    assert.ok(active);
    assert.match(active.className, /text-foreground/);
    assert.ok(active.querySelector(".bg-primary"), "active rail item paints the lime circle");
    await act(async () => root.unmount());
  });

  it("renders the captured sidebar section labels", async () => {
    const { container, root } = await mountShell();
    for (const label of ["任务", "等待输入", "云盘", "搜索", "新建任务"]) {
      assert.match(container.textContent ?? "", new RegExp(label), "label " + label);
    }
    assert.equal(container.querySelector('button[title="新建任务"]')?.textContent, "新建任务");
    const row = container.querySelector('[data-testid="project-sidebar-task"]');
    assert.ok(row, "task row keeps the captured data-testid");
    assert.equal(row.getAttribute("data-session-id"), "sess_1");
    assert.ok(container.querySelector('[data-testid="project-sidebar-awaiting-section"]'));
    await act(async () => root.unmount());
  });
});

describe("W0 shell: deleting tasks awaiting input", () => {
  it("deletes a legacy plan through its stable task ID and reloads the sidebar", async (t) => {
    const fallback = globalThis.fetch;
    const deletes: string[] = [];
    const orphan = { ...TASK, id: "plan:fixture", conversationId: "", planId: "fixture", status: "draft" };
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === "DELETE") {
        deletes.push(url);
        return Response.json({ ok: true });
      }
      if (url === "/api/conversations") return Response.json({ tasks: deletes.length ? [] : [orphan] });
      return fallback(input, init);
    };
    const { container, root } = await mountShell(false);
    t.after(async () => act(async () => root.unmount()));
    const row = container.querySelector('[data-testid="project-sidebar-task"]');
    assert.ok(row);
    await click(row.querySelector('button[aria-label="任务菜单"]'));
    await click(container.querySelector('[role="menuitem"][data-danger="true"]'));
    assert.deepEqual(deletes, ["/api/conversations/plan%3Afixture"]);
    assert.equal(container.querySelector('[data-testid="project-sidebar-task"]'), null);
    assert.deepEqual(pushed, []);
  });

  it("keeps the task visible and shows the API refusal when deletion is rejected", async (t) => {
    const fallback = globalThis.fetch;
    const alerts: string[] = [];
    const oldAlert = window.alert;
    window.alert = (message) => alerts.push(String(message));
    t.after(() => { window.alert = oldAlert; });
    globalThis.fetch = async (input, init) => init?.method === "DELETE"
      ? Response.json({ error: "请先取消再删除" }, { status: 409 })
      : fallback(input, init);
    const { container, root } = await mountShell(false);
    t.after(async () => act(async () => root.unmount()));
    const row = container.querySelector('[data-testid="project-sidebar-task"]');
    assert.ok(row);
    await click(row.querySelector('button[aria-label="任务菜单"]'));
    await click(container.querySelector('[role="menuitem"][data-danger="true"]'));
    assert.deepEqual(alerts, ["请先取消再删除"]);
    assert.ok(container.querySelector('[data-testid="project-sidebar-task"]'));
    const inlineAlert = container.querySelector('[data-testid="sidebar-task-error"]');
    assert.ok(inlineAlert && inlineAlert.textContent?.includes("请先取消再删除"));
    assert.deepEqual(pushed, []);
  });

  it("removes the task immediately on 404 (already deleted on server) without leaving a ghost row or error alert", async (t) => {
    const fallback = globalThis.fetch;
    const alerts: string[] = [];
    const oldAlert = window.alert;
    window.alert = (message) => alerts.push(String(message));
    t.after(() => { window.alert = oldAlert; });
    let deleted = false;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === "DELETE") {
        deleted = true;
        return Response.json({ error: "会话不存在" }, { status: 404 });
      }
      if (url === "/api/conversations") return Response.json({ tasks: deleted ? [] : [TASK] });
      return fallback(input, init);
    };
    const { container, root } = await mountShell(false);
    t.after(async () => act(async () => root.unmount()));
    const row = container.querySelector('[data-testid="project-sidebar-task"]');
    assert.ok(row);
    await click(row.querySelector('button[aria-label="任务菜单"]'));
    await click(container.querySelector('[role="menuitem"][data-danger="true"]'));
    assert.deepEqual(alerts, []);
    assert.equal(container.querySelector('[data-testid="project-sidebar-task"]'), null);
  });
});
