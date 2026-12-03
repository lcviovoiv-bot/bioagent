import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import React, { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { LocaleProvider } from "../../src/lib/i18n";
import {
  AUTO_MODE_STORAGE_KEY,
  ComposerRunOptionsMenu,
} from "../../src/components/workbench/ComposerRunOptionsMenu";
import { DictationComposerLayer } from "../../src/components/workbench/DictationComposerLayer";
import { parseClientRuntimeFlags } from "../../src/components/workbench/biomni/runtime-flags";
import { FilePreview } from "../../src/components/workbench/biomni/FilePreview";
import { StructureTable } from "../../src/components/workbench/biomni/StructureTable";
import { Composer } from "../../src/components/workbench/biomni/shell";
import { TaskComposer } from "../../src/components/workbench/biomni/task/TaskComposer";

function readSource(relPath: string): string {
  return readFileSync(new URL(`../../${relPath}`, import.meta.url), "utf8");
}

const MOCK_ROUTER = {
  back() {},
  forward() {},
  prefetch() {},
  push() {},
  refresh() {},
  replace() {},
} as NonNullable<React.ContextType<typeof AppRouterContext>>;

function withProviders(locale: "zh" | "en", node: React.ReactElement) {
  return createElement(
    AppRouterContext.Provider,
    { value: MOCK_ROUTER },
    createElement(LocaleProvider, { initialLocale: locale }, node),
  );
}

function setupJsdom(url = "http://localhost/new") {
  const dom = new JSDOM("<div id='root'></div>", { url, pretendToBeVisual: true });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  function setGlobal(name: string, value: unknown) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  for (const key of ["Node", "Element", "HTMLElement", "CustomEvent", "MutationObserver", "navigator", "localStorage", "sessionStorage"] as const) {
    setGlobal(key, dom.window[key]);
  }
  setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  setGlobal("self", globalThis);
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => dom.window.setTimeout(() => cb(0), 0));
  setGlobal("cancelAnimationFrame", (id: number) => dom.window.clearTimeout(id));
  setGlobal("fetch", async () => Response.json({ flags: {}, features: {} }));

  return {
    dom,
    cleanup() {
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
      dom.window.close();
    },
  };
}

describe("Part 1: ComposerRunOptionsMenu (Auto + Swarm popover)", () => {
  it("renders Auto switch and locked Swarm Beta/Unlock row matching Biomni screenshot", () => {
    const html = renderToStaticMarkup(
      withProviders(
        "zh",
        createElement(ComposerRunOptionsMenu, {
          defaultOpen: true,
          enableAutoMode: true,
          agentSwarmEnabled: false,
          side: "down",
        }),
      ),
    );
    assert.match(html, /data-testid="composer-run-options-trigger"/);
    assert.match(html, /data-testid="composer-run-options-popover"/);
    assert.match(html, /自动/);
    assert.match(html, /自动回答澄清问题并批准计划审核。/);
    assert.match(html, /data-testid="run-options-auto"/);
    assert.match(html, /role="switch"/);
    assert.match(html, /集群/);
    assert.match(html, /测试版/);
    assert.match(html, /data-testid="run-options-swarm-lock"/);
    assert.match(html, /可并行运行数百个智能体，应对复杂任务。会消耗更多积分。/);
    assert.match(html, /解锁/);
    assert.match(html, /data-testid="run-options-swarm"[^>]*data-gated="true"/);
  });

  it("renders Swarm pill switch when unlocked and hides lock/Unlock link", () => {
    const html = renderToStaticMarkup(
      withProviders(
        "en",
        createElement(ComposerRunOptionsMenu, {
          defaultOpen: true,
          enableAutoMode: true,
          agentSwarmEnabled: true,
          pricingTier: "pro",
          swarmEnabled: true,
        }),
      ),
    );
    assert.match(html, /Auto/);
    assert.match(html, /Auto-answer clarifications and approve plan reviews\./);
    assert.match(html, /Swarm/);
    assert.match(html, /Beta/);
    assert.doesNotMatch(html, /data-testid="run-options-swarm-lock"/);
    assert.doesNotMatch(html, />Unlock</);
    assert.match(html, /data-testid="run-options-swarm"[^>]*data-enabled="true"/);
    assert.match(html, /data-testid="run-options-swarm"[^>]*aria-checked="true"/);
  });

  it("toggles Auto mode, persists to localStorage, and navigates/upgrades on Unlock click", async () => {
    const env = setupJsdom();
    const { createRoot } = await import("react-dom/client");
    const root = createRoot(document.querySelector("#root")!);
    const navigated: string[] = [];
    const autoChanges: boolean[] = [];
    try {
      await act(async () => {
        root.render(
          <AppRouterContext.Provider value={MOCK_ROUTER}>
            <LocaleProvider initialLocale="zh">
              <ComposerRunOptionsMenu
                enableAutoMode={true}
                agentSwarmEnabled={false}
                onAutoModeChange={(v) => autoChanges.push(v)}
                onNavigate={(href) => navigated.push(href)}
              />
            </LocaleProvider>
          </AppRouterContext.Provider>,
        );
      });
      assert.equal(document.querySelector('[data-testid="composer-run-options-popover"]'), null);
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="composer-run-options-trigger"]')!.click();
      });
      assert.ok(document.querySelector('[data-testid="composer-run-options-popover"]'));

      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="run-options-auto"]')!.click();
      });
      assert.deepEqual(autoChanges, [true]);
      assert.equal(window.localStorage.getItem(AUTO_MODE_STORAGE_KEY), "true");

      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="run-options-swarm"]')!.click();
      });
      assert.deepEqual(navigated, ["/pricing"]);
    } finally {
      await act(async () => root.unmount());
      env.cleanup();
    }
  });

  it("hides Auto row when enableAutoMode is false", () => {
    const html = renderToStaticMarkup(
      withProviders(
        "zh",
        createElement(ComposerRunOptionsMenu, {
          defaultOpen: true,
          enableAutoMode: false,
          agentSwarmEnabled: false,
        }),
      ),
    );
    assert.doesNotMatch(html, /data-testid="run-options-auto"/);
    assert.match(html, /data-testid="run-options-swarm"/);
  });
});

describe("Part 1: Compact icon-only Dictation & Right-cluster Composer ordering", () => {
  it("renders icon-only microphone button without idle '语音输入' text by default", () => {
    const html = renderToStaticMarkup(
      withProviders(
        "zh",
        createElement(DictationComposerLayer, {
          draft: "",
          caret: 0,
          onCommit: () => {},
        }),
      ),
    );
    assert.match(html, /data-testid="dictation-mic-button"/);
    assert.match(html, /data-variant="icon"/);
    assert.match(html, /aria-label="语音输入"/);
    assert.doesNotMatch(html, />语音输入</);
  });

  it("places + and SlidersHorizontal on left cluster, and Model -> Mic -> Send on right cluster in Composer/TaskComposer", () => {
    const html = renderToStaticMarkup(
      withProviders(
        "zh",
        createElement(TaskComposer, {
          modelTier: "standard",
          showModelSelector: null,
          tipIndex: 0,
          value: "hello",
          onChange: () => {},
          onSend: () => {},
          onModelChange: () => {},
        }),
      ),
    );
    const leftIdx = html.indexOf('data-testid="composer-left-cluster"');
    const rightIdx = html.indexOf('data-testid="composer-right-cluster"');
    const addIdx = html.indexOf('data-testid="composer-add-trigger"');
    const runOptsIdx = html.indexOf('data-testid="composer-run-options-trigger"');
    const modelIdx = html.indexOf('data-testid="model-profile-selector"');
    const micIdx = html.indexOf('data-testid="dictation-mic-button"');
    const sendIdx = html.indexOf('data-testid="task-composer-send"');

    assert.ok(leftIdx >= 0 && rightIdx > leftIdx, "left cluster precedes right cluster");
    assert.ok(addIdx > leftIdx && addIdx < rightIdx, "+ trigger is in left cluster");
    assert.ok(runOptsIdx > addIdx && runOptsIdx < rightIdx, "run-options trigger is next to + in left cluster");
    assert.ok(modelIdx > rightIdx, "model selector is in right cluster");
    assert.ok(micIdx > modelIdx, "mic button is after model selector in right cluster");
    assert.ok(sendIdx > micIdx, "send button is after mic button in right cluster");
    assert.doesNotMatch(html, />语音输入</, "no idle voice text label crowding the toolbar");

    // Verify shell.tsx no longer mounts the naked SwarmToggle directly in the toolbar
    const shellSrc = readSource("src/components/workbench/biomni/shell.tsx");
    assert.doesNotMatch(shellSrc, /<SwarmToggle\b/);
    assert.match(shellSrc, /<ComposerRunOptionsMenu\b/);
    // Ensure Composer export still works directly
    assert.equal(typeof Composer, "function");
  });

  it("places + and run-options on left, and Standard/Max/Adaptive -> Mic -> Send on right in NewTaskView", async () => {
    const env = setupJsdom();
    const [{ createRoot }, { NewTaskView }] = await Promise.all([
      import("react-dom/client"),
      import("../../src/components/workbench/biomni/NewTaskView"),
    ]);
    const router = { push() {}, prefetch() {} } as NonNullable<React.ContextType<typeof AppRouterContext>>;
    const root = createRoot(document.querySelector("#root")!);
    try {
      await act(async () => {
        root.render(
          <AppRouterContext.Provider value={router}>
            <SearchParamsContext.Provider value={new URLSearchParams()}>
              <LocaleProvider initialLocale="zh">
                <NewTaskView showCapabilities={false} showModelSelector={null} />
              </LocaleProvider>
            </SearchParamsContext.Provider>
          </AppRouterContext.Provider>,
        );
      });
      const left = document.querySelector('[data-testid="composer-left-cluster"]')!;
      const right = document.querySelector('[data-testid="composer-right-cluster"]')!;
      assert.ok(left.querySelector('[data-testid="composer-add-trigger"]'));
      assert.ok(left.querySelector('[data-testid="composer-run-options-trigger"]'));
      assert.equal(left.querySelector('[data-testid="dictation-mic-button"]'), null);

      const rightHtml = right.innerHTML;
      const modelIdx = rightHtml.indexOf('data-testid="model-profile-selector"');
      const micIdx = rightHtml.indexOf('data-testid="dictation-mic-button"');
      const sendIdx = rightHtml.indexOf('aria-label="发送"');
      assert.ok(modelIdx >= 0 && micIdx > modelIdx && sendIdx > micIdx, "right cluster order: Model -> Mic -> Send");

      // Open model dropdown and verify Standard, Max, and Adaptive options exist
      await act(async () => {
        right.querySelector<HTMLButtonElement>('[data-testid="model-profile-selector"]')!.click();
      });
      assert.ok(right.querySelector('[data-model-tier="standard"]'));
      assert.ok(right.querySelector('[data-model-tier="max"]'));
      assert.ok(right.querySelector('[data-model-tier="adaptive"]'));
    } finally {
      await act(async () => root.unmount());
      env.cleanup();
    }
  });
});

describe("Part 2: runtime-flags + enableKetcherPreviews UI wiring", () => {
  it("parses enableKetcherPreviews (default false) and enableAutoMode (default true) from /api/flags", () => {
    const defaults = parseClientRuntimeFlags({});
    assert.equal(defaults.enableKetcherPreviews, false);
    assert.equal(defaults.enableAutoMode, true);

    const enabled = parseClientRuntimeFlags({
      features: {
        showModelSelector: true,
        enableKetcherPreviews: true,
        enableAutoMode: false,
      },
      flags: {
        "agent-swarm": { key: "agent-swarm", value: true, reason: "TARGETING_MATCH" },
      },
    });
    assert.equal(enabled.showModelSelector, true);
    assert.equal(enabled.enableKetcherPreviews, true);
    assert.equal(enabled.enableAutoMode, false);
    assert.equal(enabled.agentSwarm, true);

    const badString = parseClientRuntimeFlags({
      features: { enableKetcherPreviews: "true" as unknown as boolean },
    });
    assert.equal(badString.enableKetcherPreviews, false);
  });

  it("gates .ket/.rxn/.cdxml/.cml previews in FilePreview on enableKetcherPreviews", () => {
    for (const filename of ["sketch.ket", "scheme.rxn", "pathway.cdxml", "ligand.cml"]) {
      const offHtml = renderToStaticMarkup(
        withProviders(
          "en",
          createElement(FilePreview, {
            file: { id: "k1", name: filename, relPath: `u/p/${filename}` },
            userId: "u",
            onClose: () => {},
            enableKetcherPreviews: false,
            initialText: '{"root":{"nodes":[]}}',
          }),
        ),
      );
      assert.match(offHtml, /data-testid="file-preview-ketcher-text-fallback"/, `${filename} off should use text fallback`);
      assert.match(offHtml, /data-preview-mode="text-fallback"/);
      assert.doesNotMatch(offHtml, /data-testid="open-in-ketcher"/);

      const onHtml = renderToStaticMarkup(
        withProviders(
          "en",
          createElement(FilePreview, {
            file: { id: "k1", name: filename, relPath: `u/p/${filename}` },
            userId: "u",
            onClose: () => {},
            enableKetcherPreviews: true,
            initialText: '{"root":{"nodes":[]}}',
          }),
        ),
      );
      assert.match(onHtml, /data-testid="file-preview-ketcher"/, `${filename} on should enable Ketcher preview`);
      assert.match(onHtml, /data-preview-mode="ketcher-with-text-fallback"/);
      assert.match(onHtml, /data-testid="open-in-ketcher"/);
    }
  });

  it("gates .mol Ketcher preview in FilePreview on enableKetcherPreviews", () => {
    const sampleMol = "\n  RDKit\n\n  1  0  0  0  0  0  0  0  0  0999 V2000\n    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\nM  END\n";
    const offHtml = renderToStaticMarkup(
      withProviders(
        "en",
        createElement(FilePreview, {
          file: { id: "m1", name: "hit.mol", relPath: "u/p/hit.mol" },
          userId: "u",
          onClose: () => {},
          enableKetcherPreviews: false,
          initialText: sampleMol,
        }),
      ),
    );
    assert.match(offHtml, /data-preview-mode="molstar-3d"/);
    assert.doesNotMatch(offHtml, /data-testid="open-in-ketcher"/);

    const onHtml = renderToStaticMarkup(
      withProviders(
        "en",
        createElement(FilePreview, {
          file: { id: "m1", name: "hit.mol", relPath: "u/p/hit.mol" },
          userId: "u",
          onClose: () => {},
          enableKetcherPreviews: true,
          initialText: sampleMol,
        }),
      ),
    );
    assert.match(onHtml, /data-preview-mode="ketcher-with-3d-fallback"/);
    assert.match(onHtml, /data-testid="open-in-ketcher"/);
  });

  it("gates StructureTable 2D structure view on enableKetcherPreviews", () => {
    const table = [
      ["name", "smiles"],
      ["benzene", "c1ccccc1"],
    ];

    const offHtml = renderToStaticMarkup(
      withProviders(
        "en",
        createElement(StructureTable, {
          table,
          headerRow: true,
          enableKetcherPreviews: false,
        }),
      ),
    );
    assert.match(offHtml, /data-structure-view="disabled"/);
    assert.doesNotMatch(offHtml, /data-testid="structure-columns"/);
    assert.doesNotMatch(offHtml, /data-testid="cell-structure"/);
    assert.match(offHtml, /c1ccccc1/);

    const onHtml = renderToStaticMarkup(
      withProviders(
        "en",
        createElement(StructureTable, {
          table,
          headerRow: true,
          enableKetcherPreviews: true,
        }),
      ),
    );
    assert.match(onHtml, /data-structure-view="enabled"/);
    assert.match(onHtml, /data-testid="structure-columns"/);
    assert.match(onHtml, /data-testid="cell-structure"/);
  });
});

describe("Brand hygiene & BioAgent theme tokens for Workstream A UI files", () => {
  it("contains zero Biomni or Phylo strings and zero Phylo/Biomni palette hex codes in ComposerRunOptionsMenu and DictationComposerLayer", () => {
    const bannedHex = /#(eaed69|e3e64a|6b6e1a|8a9418|c5cf54|f7f6f2|efeee6|d8d5cc|f2f1ec)\b/i;
    for (const file of [
      "src/components/workbench/ComposerRunOptionsMenu.tsx",
      "src/components/workbench/DictationComposerLayer.tsx",
    ]) {
      const src = readSource(file);
      assert.doesNotMatch(src, /\bBiomni\b/i, `${file} must not leak Biomni`);
      assert.doesNotMatch(src, /\bPhylo\b/i, `${file} must not leak Phylo`);
      assert.doesNotMatch(src, bannedHex, `${file} must use BioAgent theme tokens, not Phylo/Biomni palette hexes`);
    }
    const selectorSrc = readSource("src/components/workbench/ModelSelector.tsx");
    assert.doesNotMatch(selectorSrc, bannedHex, "ModelSelector must use BioAgent theme tokens");
    const menuSrc = readSource("src/components/workbench/ComposerRunOptionsMenu.tsx");
    assert.match(menuSrc, /text-primary/, "Unlock link and lock icon use BioAgent primary accent");
    assert.match(menuSrc, /bg-primary/, "Auto/Swarm switches use BioAgent primary accent");
    assert.match(menuSrc, /bg-popover/, "Popover surface uses BioAgent popover token");
  });
});
