import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";

/**
 * WB2R — the sidebar toggle must actually toggle.
 *
 * The header button (lucide `PanelLeft`, next to the project-settings gear) used
 * to render without an onClick, so clicking it did nothing. These assertions
 * click the real DOM node and watch the two states the user sees: the full
 * sidebar, and the 44px strip that carries the button back to the same corner.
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
        <BioAgentShell activeRail="projects">
          <div>main</div>
        </BioAgentShell>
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
  it("collapses to a narrow strip and expands back from it", async () => {
    window.localStorage.clear();
    const { container, root } = await mountShell();

    assert.ok(!sidebar(container).className.includes("hidden"), "starts expanded");

    const collapse = container.querySelector('button[aria-controls="bioagent-sidebar"]');
    assert.ok(collapse, "the header toggle is wired to the sidebar region");
    assert.equal(collapse.getAttribute("aria-expanded"), "true");

    await click(collapse);
    assert.ok(sidebar(container).className.includes("hidden"), "collapsed hides the panel");
    assert.equal(window.localStorage.getItem("bioagent.sidebar.collapsed"), "1");

    const expand = container.querySelector('button[aria-expanded="false"]');
    assert.ok(expand, "the collapsed strip still offers a way back");
    assert.match(expand.getAttribute("aria-label") ?? "", /侧栏/);

    await click(expand);
    assert.ok(!sidebar(container).className.includes("hidden"), "expand restores the panel");
    assert.equal(window.localStorage.getItem("bioagent.sidebar.collapsed"), "0");

    await act(async () => root.unmount());
  });

  it("Ctrl+B toggles the same state", async () => {
    window.localStorage.clear();
    const { container, root } = await mountShell();

    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "b", ctrlKey: true }));
    });
    assert.ok(sidebar(container).className.includes("hidden"), "Ctrl+B collapses");

    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "b", ctrlKey: true }));
    });
    assert.ok(!sidebar(container).className.includes("hidden"), "Ctrl+B expands again");

    await act(async () => root.unmount());
  });
});
