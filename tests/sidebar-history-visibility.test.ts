/**
 * C3（方案 T3）—— 历史任务可见性：侧栏不得把「已答完的历史」说成「还没有任务」。
 *
 * 机理（方案 §2.3，不是持久化丢失）：
 *   M1 主因：`tasks.ts:204` 里历史任务必然 `done:true` → `BiomniShell` 的
 *      `doneCollapsed` 默认 `true` → 「等待输入」区 `awaiting=0` 时打印
 *      `sidebar.noTasks`「还没有任务，开始一次分析就会出现在这里。」，
 *      而任务全在默认折叠的分隔线后面 → UI 在说谎。
 *   M2：`ProjectTasksView` 又一次 `filter(t => t.projectId === projectId)`，把服务端
 *      有意返回的 `projectId=null` 快速任务丢掉 → 「还没有任务。」。
 *
 * 断言分两层：
 *   - 行为层（jsdom 挂真实 `BioAgentShell` + 假 `/api/conversations`）：空态文案分流、
 *     已完成区默认展开、行可点进深链、awaiting 存在时仍折叠、手动收起后不再自动展开、
 *     抓取回放不受影响；
 *   - 契约层（源码级）：`ProjectTasksView` 不再二次过滤、空态带 `!error` 守卫
 *     （方案 §2.3.2 明确不抽纯函数，故此处以源码契约为准并注明）。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import React from "react";
import { MESSAGES } from "../src/lib/i18n/messages";

const repoRoot = process.cwd();
const NO_TASKS = "sidebar.noTasks";
const NO_AWAITING_HISTORY = "sidebar.noAwaitingHistory";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/workbench/t/new",
  pretendToBeVisual: true,
});

const globals = globalThis as unknown as Record<string, unknown>;
globals.window = dom.window;
globals.document = dom.window.document;
globals.HTMLElement = dom.window.HTMLElement;
globals.Element = dom.window.Element;
globals.Node = dom.window.Node;
globals.MouseEvent = dom.window.MouseEvent;
globals.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globals.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globals.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
globals.IS_REACT_ACT_ENVIRONMENT = true;
globals.self = globals;
globals.requestIdleCallback = (cb: (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void) =>
  setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 0 }), 0);
globals.cancelIdleCallback = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
Object.defineProperty(globals, "navigator", { value: dom.window.navigator, configurable: true });

type TaskFixture = {
  id: string;
  conversationId: string;
  planId: string;
  title: string;
  status: string;
  pipelineId: string;
  projectId: string | null;
  groupId: string;
  createdAt: string;
  done: boolean;
};

/** 历史任务：最后一轮是助手消息、没有仍在执行的 run → 服务端给 `done: true`。 */
function doneTask(index: number, title: string): TaskFixture {
  return {
    id: `conv-done-${index}`,
    conversationId: `conv-done-${index}`,
    planId: "",
    title,
    status: "succeeded",
    pipelineId: "biomni-v1",
    projectId: "p1",
    groupId: "",
    createdAt: new Date(2026, 10, index + 1, 9, 0, 0).toISOString(),
    done: true,
  };
}

/** 正在等用户输入的任务。 */
function awaitingTask(title: string): TaskFixture {
  return {
    id: "conv-awaiting",
    conversationId: "conv-awaiting",
    planId: "",
    title,
    status: "waiting_for_approval",
    pipelineId: "biomni-v1",
    projectId: "p1",
    groupId: "",
    createdAt: new Date(2026, 11, 1, 9, 0, 0).toISOString(),
    done: false,
  };
}

function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
}

function apiFetch(tasks: TaskFixture[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = requestUrl(input);
    if (url.includes("/api/auth/me")) {
      return { status: 200, ok: true, json: async () => ({ user: { nickname: "研究员", email: "ra@example.com" } }) };
    }
    if (url.includes("/api/conversations")) return { status: 200, ok: true, json: async () => ({ tasks }) };
    if (url.includes("/groups")) return { status: 200, ok: true, json: async () => ({ groups: [] }) };
    return {
      status: 200,
      ok: true,
      json: async () => ({ project: { id: "p1", name: "Quick Tasks" }, files: [], role: "owner" }),
    };
  }) as unknown as typeof fetch;
}

/** 把 i18n 模板渲染成 {count} 已代入的字符串（断言不绑具体措辞，只绑「用的是哪个键」）。 */
function renderTemplate(key: string, count: number): string {
  const raw = (MESSAGES.zh as Record<string, string>)[key];
  assert.ok(typeof raw === "string" && raw.length > 0, `messages.ts 的 zh 字典缺少键 ${key}`);
  return raw.replace(/\{count\}/g, String(count));
}

/** 去掉所有空白再比对：JSX 换行与排版空格不该让文案断言变脆。 */
function squeeze(value: string): string {
  return value.replace(/\s+/g, "");
}

type MountOptions = {
  tasks: TaskFixture[];
  capturedTasks?: TaskFixture[];
};

async function mountSidebar(options: MountOptions) {
  globalThis.fetch = apiFetch(options.tasks);
  const [client, shell, nav, hooks] = await Promise.all([
    import("react-dom/client"),
    import("../src/components/workbench/biomni/BiomniShell"),
    import("next/dist/shared/lib/app-router-context.shared-runtime"),
    import("next/dist/shared/lib/hooks-client-context.shared-runtime"),
  ]);
  const pushed: string[] = [];
  const router = {
    push: (href: string) => { pushed.push(String(href)); },
    replace: () => undefined,
    refresh: () => undefined,
    back: () => undefined,
    forward: () => undefined,
    prefetch: () => undefined,
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = client.createRoot(container);
  const { act } = React;

  const shellProps: Record<string, unknown> = { activeRail: "projects", selectedProjectId: "p1" };
  if (options.capturedTasks) shellProps.capturedTasks = options.capturedTasks;

  await act(async () => {
    root.render(
      React.createElement(
        nav.AppRouterContext.Provider,
        { value: router as never },
        React.createElement(
          hooks.PathnameContext.Provider,
          { value: "/workbench/t/new" },
          React.createElement(
            hooks.SearchParamsContext.Provider,
            { value: new URLSearchParams("") },
            React.createElement(shell.BioAgentShell, shellProps, React.createElement("div", null, "main")),
          ),
        ),
      ),
    );
  });

  const sidebar = container.querySelector<HTMLElement>("#bioagent-sidebar");
  assert.ok(sidebar, "侧栏区域必须渲染出来");
  // load() 与自动展开都是 effect 驱动的：等到「加载中…」消失再多给两拍。
  for (let tick = 0; tick < 40; tick += 1) {
    if (!(sidebar.textContent || "").includes("加载中")) break;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

  return {
    sidebar,
    pushed,
    /** 当前渲染出来的任务行（`data-testid="project-sidebar-task"`）。 */
    rows: () => Array.from(sidebar.querySelectorAll<HTMLElement>('[data-testid="project-sidebar-task"]')),
    text: () => squeeze(sidebar.textContent || ""),
    async click(node: Element | null) {
      assert.ok(node, "要点击的控件必须存在");
      await act(async () => {
        (node as HTMLElement).click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    },
    /** 给 React 把 effect 跑完的机会（自动展开逻辑住在 effect 里）。 */
    async settle(ticks = 3) {
      for (let tick = 0; tick < ticks; tick += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }
    },
    doneToggle: () => sidebar.querySelector('[aria-label="折叠已完成任务"], [aria-label="Toggle completed tasks"]'),
    async unmount() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("C3 i18n：空态文案必须分流", () => {
  it("zh / en 都新增 sidebar.noAwaitingHistory，并带 {count} 占位", () => {
    for (const locale of ["zh", "en"] as const) {
      const raw = (MESSAGES[locale] as Record<string, string>)[NO_AWAITING_HISTORY];
      assert.ok(
        typeof raw === "string" && raw.length > 0,
        `messages.ts 的 ${locale} 字典缺少 ${NO_AWAITING_HISTORY}（方案 §2.3.1 要求 zh + en 同键同改）`,
      );
      assert.match(raw, /\{count\}/, `${locale}.${NO_AWAITING_HISTORY} 必须带 {count} 占位（t() 用它代入已完成数量）`);
    }
  });

  it("sidebar.noTasks 仍然保留（真·一条任务都没有时仍然正确）", () => {
    for (const locale of ["zh", "en"] as const) {
      assert.ok(
        typeof (MESSAGES[locale] as Record<string, string>)[NO_TASKS] === "string",
        `${locale}.${NO_TASKS} 不得删除：它在「一条任务都没有」时仍是正确文案`,
      );
    }
  });
});

describe("C3 侧栏行为：0 awaiting + N done", () => {
  const history = [doneTask(0, "肺癌空间单细胞注释"), doneTask(1, "bulk RNA-seq 差异表达"), doneTask(2, "ChIP-seq 峰值注释")];

  it("不再打印「还没有任务」，改用 noAwaitingHistory 并且已完成区默认展开", async () => {
    const view = await mountSidebar({ tasks: history });
    try {
      const text = view.text();
      const noTasksText = squeeze((MESSAGES.zh as Record<string, string>)[NO_TASKS] ?? "还没有任务");
      assert.equal(
        text.includes(noTasksText),
        false,
        `侧栏里有 ${history.length} 条历史任务，却仍打印「还没有任务」空态 —— 这就是用户报的「历史全丢了」。实际文案：${text.slice(0, 200)}`,
      );

      const rows = view.rows();
      assert.equal(
        rows.length,
        history.length,
        `已完成区必须默认展开（方案 T3-1：全新登录后历史任务要看得见），实际渲染 ${rows.length} 行`,
      );
      for (const task of history) {
        assert.ok(
          rows.some((row) => (row.textContent || "").includes(task.title)),
          `历史任务「${task.title}」必须出现在侧栏里`,
        );
      }

      const template = (MESSAGES.zh as Record<string, string>)[NO_AWAITING_HISTORY];
      assert.ok(template, `messages.ts 的 zh 字典缺少键 ${NO_AWAITING_HISTORY}（方案 §2.3.1）`);
      assert.ok(
        text.includes(squeeze(renderTemplate(NO_AWAITING_HISTORY, history.length))),
        `空态必须改用 ${NO_AWAITING_HISTORY} 并代入 count=${history.length}；实际文案：${text.slice(0, 200)}`,
      );
    } finally {
      await view.unmount();
    }
  });

  it("历史任务行仍可点进深链 /workbench/t/<id>", async () => {
    const view = await mountSidebar({ tasks: history });
    try {
      const rows = view.rows();
      assert.ok(rows.length > 0, "没有可点击的历史任务行");
      await view.click(rows[0]);
      assert.ok(
        view.pushed.some((href) => href.startsWith("/workbench/t/conv-done-")),
        `点击历史任务必须跳它的深链，实际跳转：${view.pushed.join(", ") || "(无)"}`,
      );
    } finally {
      await view.unmount();
    }
  });

  it("用户手动收起后，不再被自动展开（doneAutoExpanded 只触发一次）", async () => {
    const view = await mountSidebar({ tasks: history });
    try {
      assert.ok(view.rows().length > 0, "前置条件：默认已展开");
      await view.click(view.doneToggle());
      assert.equal(view.rows().length, 0, "手动收起后历史行应当隐藏");
      // 再给几拍并把 effect 跑完：任何「每次渲染都自动展开」的实现都会在这里被抓住。
      await view.settle(3);
      assert.equal(view.rows().length, 0, "收起状态必须被尊重，不得反复自动展开（`doneAutoExpanded` 一次性标记）");
    } finally {
      await view.unmount();
    }
  });
});

describe("C3 侧栏行为：有 awaiting 时不改变现状", () => {
  it("1 awaiting + 3 done → 只有 awaiting 行可见，已完成区仍默认折叠", async () => {
    const tasks = [awaitingTask("等你确认执行计划"), doneTask(0, "肺癌空间单细胞注释"), doneTask(1, "bulk RNA-seq 差异表达")];
    const view = await mountSidebar({ tasks });
    try {
      const rows = view.rows();
      assert.equal(rows.length, 1, `awaiting 存在时已完成区不得自动展开（像素门约束），实际 ${rows.length} 行`);
      assert.match(rows[0].textContent || "", /等你确认执行计划/);
      assert.notEqual(rows[0].getAttribute("data-done"), "true", "这一行必须是「等待输入」的未完成任务");

      const toggle = view.doneToggle();
      assert.ok(toggle, "已折叠的已完成区仍然要有一个可展开控件");
      assert.equal(toggle.getAttribute("aria-expanded"), "false", "有 awaiting 时已完成区保持折叠");

      const awaitingSection = view.sidebar.querySelector<HTMLElement>('[data-testid="project-sidebar-awaiting-section"]');
      assert.ok(awaitingSection, "「等待输入」区必须存在");
      assert.match(awaitingSection.textContent || "", /1/, "「等待输入」计数必须是 1，不能把历史任务也算进来");
    } finally {
      await view.unmount();
    }
  });

  it("抓取回放（capturedTasks）不自动展开：像素门依赖默认折叠", async () => {
    const view = await mountSidebar({ tasks: [], capturedTasks: [doneTask(0, "存档任务")] as TaskFixture[] });
    try {
      assert.equal(view.rows().length, 0, "回放页的已完成区必须保持默认折叠（capturedDoneCollapsed 的语义）");
      const toggle = view.doneToggle();
      assert.ok(toggle, "回放页也需要可展开控件");
      assert.equal(toggle.getAttribute("aria-expanded"), "false");
    } finally {
      await view.unmount();
    }
  });
});

describe("C3 契约（源码级）：项目任务页不再二次过滤", () => {
  const VIEW = "src/components/workbench/biomni/ProjectTasksView.tsx";

  it("不再用 projectId 二次过滤掉服务端有意返回的快速任务", () => {
    const source = readFileSync(join(repoRoot, VIEW), "utf8");
    assert.doesNotMatch(
      source,
      /\.filter\(\s*\(?\s*task\s*\)?\s*=>\s*task\.projectId\s*===\s*projectId\s*\)/,
      `${VIEW} 仍把 projectId 为空的行过滤掉：服务端 tasks.ts:266-275 有意带回「本人但未归属项目」的快速任务，` +
        "客户端再过滤一次就会让页面显示「还没有任务。」（方案 §2.3.2 M2）",
    );
    assert.match(
      source,
      /setTasks\(\s*data\.tasks\s*\|\|\s*\[\]\s*\)/,
      `期望直接采纳服务端结果 setTasks(data.tasks || [])；或显式写成 filter((t) => !t.projectId || t.projectId === projectId)`,
    );
  });

  it("空态只在「非加载中 + 无错误」时出现（错误态不再叠加「还没有任务。」）", () => {
    const source = readFileSync(join(repoRoot, VIEW), "utf8");
    assert.match(
      source,
      /!loading\s*&&\s*!error\s*&&\s*filtered\.length\s*===\s*0/,
      `${VIEW} 的空态条件必须带 !error 守卫：接口失败时只报错，不能同时声称「还没有任务。」`,
    );
  });
});
