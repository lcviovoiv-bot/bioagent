import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

/**
 * WB2R + W0 — the sidebar toggle must actually toggle.
 *
 * W0 replaced the old 44px "collapsed strip" with the captured Biomni state:
 * the sidebar wrapper animates 320px → 0px, its content fades to
 * opacity-0/pointer-events-none, and only the 60px rail remains. The preference
 * applies during the current app session and Ctrl+B toggles the same state.
 */

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/workbench",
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
// Next's <Link> schedules visibility work through requestIdleCallback/self.
globals.self = globals;
globals.requestIdleCallback = (cb: (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void) =>
  setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 0 }), 0);
globals.cancelIdleCallback = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
Object.defineProperty(globals, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
globalThis.fetch = (async () => ({
  status: 200,
  ok: true,
  json: async () => ({ project: { id: "p1", name: "Quick Tasks" }, files: [], tasks: [] }),
})) as unknown as typeof fetch;

const { act } = React;

type ShellModule = typeof import("../src/components/workbench/biomni/BiomniShell");
type ClientModule = typeof import("react-dom/client");
type NavModule = typeof import("next/dist/shared/lib/app-router-context.shared-runtime");

let modules: { createRoot: ClientModule["createRoot"]; shell: ShellModule; nav: NavModule } | null =
  null;

/** React DOM and the shell import after the jsdom globals exist. */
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

const ROUTER = {
  push: () => undefined,
  replace: () => undefined,
  refresh: () => undefined,
  back: () => undefined,
  forward: () => undefined,
  prefetch: () => undefined,
};

async function mountShell() {
  const { createRoot, shell, nav } = await loadModules();
  const { BioAgentShell } = shell;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <nav.AppRouterContext.Provider value={ROUTER as never}>
        <SearchParamsContext.Provider value={new URLSearchParams(dom.window.location.search)}>
          <BioAgentShell activeRail="projects">
            <div>main</div>
          </BioAgentShell>
        </SearchParamsContext.Provider>
      </nav.AppRouterContext.Provider>,
    );
  });
  return { container, root };
}

function sidebar(container: HTMLElement) {
  const el = container.querySelector<HTMLElement>("#bioagent-sidebar");
  assert.ok(el, "the sidebar region renders with an id the toggle can address");
  return el;
}

async function click(node: Element | null) {
  assert.ok(node, "the control is rendered");
  await act(async () => {
    (node as HTMLElement).click();
  });
}

describe("BioAgentShell sidebar toggle", () => {
  it("collapses to a 0-width rail-only layout and expands back", async () => {
    window.localStorage.clear();
    const { container, root } = await mountShell();

    assert.equal(sidebar(container).style.width, "320px", "starts expanded");
    assert.equal(sidebar(container).getAttribute("data-collapsed"), null);

    const collapse = container.querySelector('button[title="收起面板"][aria-controls="bioagent-sidebar"]');
    assert.ok(collapse, "the localized header toggle controls the sidebar");
    assert.equal(collapse.getAttribute("aria-expanded"), "true");

    await click(collapse);
    assert.equal(sidebar(container).style.width, "0px", "collapsed leaves only the 60px rail");
    assert.equal(sidebar(container).getAttribute("data-collapsed"), "true");
    const content = sidebar(container).querySelector(".absolute.inset-0");
    assert.ok(content, "sidebar content wrapper exists");
    assert.match(content.className, /opacity-0/);
    assert.match(content.className, /pointer-events-none/);
    assert.equal(window.localStorage.getItem("bioagent.sidebar.collapsed"), null);
    assert.equal(collapse.getAttribute("aria-expanded"), "false");

    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "b", ctrlKey: true }));
    });
    assert.equal(sidebar(container).style.width, "320px", "Ctrl+B restores the panel");
    assert.equal(window.localStorage.getItem("bioagent.sidebar.collapsed"), null);

    await act(async () => root.unmount());
  });

  it("Ctrl+B toggles the same state", async () => {
    window.localStorage.clear();
    const { container, root } = await mountShell();

    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "b", ctrlKey: true }));
    });
    assert.equal(sidebar(container).style.width, "0px", "Ctrl+B collapses");

    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "b", ctrlKey: true }));
    });
    assert.equal(sidebar(container).style.width, "320px", "Ctrl+B expands again");

    await act(async () => root.unmount());
  });
});
