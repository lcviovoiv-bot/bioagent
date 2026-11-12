import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act, useState } from "react";
import { JSDOM } from "jsdom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

test("composer typeahead lists resources for @ and attaches a skill for +", async (t) => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost", pretendToBeVisual: true });
  const globals = new Map<string, PropertyDescriptor | undefined>();
  function install(name: string, value: unknown) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  install("window", dom.window);
  for (const key of ["document", "navigator", "Node", "Element", "HTMLElement", "MutationObserver", "CustomEvent", "localStorage"] as const) {
    install(key, dom.window[key]);
  }
  install("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  install("requestAnimationFrame", (cb: FrameRequestCallback) => dom.window.setTimeout(() => cb(0), 0));
  install("cancelAnimationFrame", (id: number) => dom.window.clearTimeout(id));
  install("IS_REACT_ACT_ENVIRONMENT", true);
  t.after(() => {
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  });

  const [{ createRoot }, { Composer }, { LocaleProvider }] = await Promise.all([
    import("react-dom/client"),
    import("../src/components/workbench/biomni/shell"),
    import("../src/lib/i18n"),
  ]);

  const skills: Array<{ id: string; name: string }> = [];
  const router = {} as NonNullable<React.ContextType<typeof AppRouterContext>>;
  const root = createRoot(document.querySelector("#root")!);

  function Harness({ initial }: { initial: string }) {
    const [value, setValue] = useState(initial);
    return (
      <AppRouterContext.Provider value={router}>
        <LocaleProvider initialLocale="en">
          <Composer
            value={value}
            onChange={setValue}
            onSend={() => {}}
            autoMode={false}
            onAutoModeChange={() => {}}
            model="Standard"
            onModelChange={() => {}}
            tip="tip"
            onAttachSkill={(skill) => skills.push(skill)}
            onNavigate={() => {}}
            autoModeAvailable={false}
          />
        </LocaleProvider>
      </AppRouterContext.Provider>
    );
  }

  async function openToken(token: string) {
    const { setComposerFieldCaret } = await import("../src/components/workbench/ComposerTypeahead");
    await act(async () => root.render(<Harness key={token} initial={token} />));
    await act(async () => {
      const field = document.querySelector<HTMLDivElement>('[data-testid="task-composer-input"]')!;
      assert.ok(field);
      field.focus();
      setComposerFieldCaret(field, token.length);
      field.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: "End", bubbles: true }));
    });
  }

  try {
    await openToken("@Pub");
    const list = document.querySelector('[data-testid="composer-typeahead"]');
    assert.ok(list, "resource typeahead should open for @");
    assert.equal(list!.getAttribute("data-kind"), "resource");
    const sections = document.querySelector('[data-testid="composer-typeahead-sections"]');
    assert.ok(sections, "resource typeahead should show Biomni section tabs");
    assert.ok(sections!.querySelector('[data-section="database"]'));
    assert.match(list!.textContent || "", /PubMed/);

    await act(async () => {
      const item = [...document.querySelectorAll('[data-testid="composer-typeahead-item"]')]
        .find((node) => node.textContent?.includes("PubMed"));
      assert.ok(item);
      item!.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    });
    assert.match(document.querySelector('[data-testid="task-composer-input"]')!.textContent || "", /@PubMed /);

    await openToken("+clinical-trial-design");
    const skillList = document.querySelector('[data-testid="composer-typeahead"]');
    assert.ok(skillList);
    assert.equal(skillList!.getAttribute("data-kind"), "skill");

    await act(async () => {
      const item = document.querySelector<HTMLButtonElement>('[data-testid="composer-typeahead-item"]');
      assert.ok(item);
      item!.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    });
    assert.ok(skills.length >= 1);
    assert.equal(skills[0]?.id, "clinical-trial-design-simulation");
  } finally {
    await act(async () => root.unmount());
  }
});
