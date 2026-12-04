import React, { act } from "react";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import type { MessageKey } from "../src/lib/i18n/messages";

/**
 * Captured chrome accessible names.
 *
 * Each name below is copied verbatim from the reference DOM capture — not
 * translated, not paraphrased:
 *   - "Expand traces"               _ui_capture/pages/ui__ask_in_new_task.html (button[title])
 *   - "Refresh results from storage" _ui_capture/pages/projects__proj_8c9b116ac5__tasks__sess_1f66300dc2b1.html
 *                                   (button[title], icon-only)
 */

let dom: import("jsdom").JSDOM;
let createRoot: typeof import("react-dom/client").createRoot;
let MessageRow: typeof import("../src/components/workbench/biomni/task/ChatColumn").MessageRow;
let DockPanel: typeof import("../src/components/workbench/biomni/task/TaskDock").DockPanel;
const previous = new Map<string, PropertyDescriptor | undefined>();

before(async () => {
  const { JSDOM } = await import("jsdom");
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/workbench" });
  const values: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: globalThis.fetch,
  };
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  ({ createRoot } = await import("react-dom/client"));
  const [chat, dock] = await Promise.all([
    import("../src/components/workbench/biomni/task/ChatColumn"),
    import("../src/components/workbench/biomni/task/TaskDock"),
  ]);
  MessageRow = chat.MessageRow;
  DockPanel = dock.DockPanel;
});

after(() => {
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function mount(node: React.ReactElement) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  return {
    host,
    unmount() {
      act(() => root.unmount());
      host.remove();
    },
  };
}

describe("captured chrome accessible names", () => {
  it("the trace expander carries the captured button title 'Expand traces'", () => {
    const { host, unmount } = mount(
      <MessageRow
        message={{
          id: "a1-trace",
          role: "assistant",
          content: "",
          a1Events: [{ type: "thinking", round: 0, text: "checking inputs" }],
        }}
        onToggleExecutor={() => undefined}
      />,
    );

    const expander = host.querySelector('button[title="Expand traces"]');
    assert.ok(expander, "the executor/trace toggle renders the captured title");
    assert.equal(expander.tagName, "BUTTON");

    unmount();
  });

  it("the results refresh control carries 'Refresh results from storage'", () => {
    const html = renderToStaticMarkup(
      <DockPanel
        index={0}
        panelKey="results"
        files={[]}
        userId=""
        empty={{
          titleKey: "panel.emptyResults" as MessageKey,
          hintKey: "panel.emptyResultsHint" as MessageKey,
        }}
        conversationId="sess_test"
        todoState={{ status: "ready", error: null }}
        resultsState={{ status: "ready", error: null }}
        computeState={{ status: "ready", error: null }}
        jobs={[]}
        onRetryTodo={() => undefined}
        onRetryResults={() => undefined}
        onRetryCompute={() => undefined}
        onDeleteFile={() => undefined}
        onPreviewFile={() => undefined}
        onRefresh={() => Promise.resolve()}
        onClose={() => undefined}
      />,
    );

    assert.match(html, /<button[^>]*title="Refresh results from storage"/);
    assert.match(html, /<button[^>]*aria-label="Refresh results from storage"/);
  });
});
