import { test } from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import { PIPELINE_REFERENCES } from "../src/lib/biomni/pipeline-hub";
import { pipelineIO } from "../src/lib/biomni/pipeline-io";
import modules from "../src/lib/biomni/module-references.json";
import { getBioAgentSkillMeta } from "../src/lib/biomni/skills-index";
import { buildRelatedStatus } from "../src/lib/biomni/pipeline-hub-status";
import { PIPELINES, USER_RUNNABLE_PIPELINE_IDS, pipelineCapabilityStatus } from "../src/lib/pipelines/catalog";
import { withAppRouter } from "./support/app-router-stub";

test("captured references cover the workflows and the captured module pages", () => {
  assert.equal(PIPELINE_REFERENCES.length, 10);
  assert.deepEqual(new Set(PIPELINE_REFERENCES.map((item) => item.id)), new Set(Object.keys(pipelineIO)));
  for (const item of Object.values(pipelineIO)) {
    assert.equal(item.inputs.zh.length, item.inputs.en.length);
    assert.equal(item.outputs.zh.length, item.outputs.en.length);
    assert.equal(new URL(item.sourceUrl).hostname, "nf-co.re");
  }
  // 上游 module 目录已全量抓取（73 满页 + 1 个尾页）。钉死页数会随上游再漂，
  // 这里守的是「分页形状」：除尾页外每页 30 条，尾页非空且不超过 30 条。
  const pages = modules.map((page) => page.length);
  assert.ok(pages.length >= 2, "captured module references must paginate");
  for (const size of pages.slice(0, -1)) assert.equal(size, 30, "every page but the last is full");
  assert.ok(pages.at(-1)! > 0 && pages.at(-1)! <= 30, "the last page is partial");
  for (const item of modules.flat()) assert.equal(new URL(item.url).hostname, "nf-co.re");
  const mapped = buildRelatedStatus();
  for (const [id, state] of Object.entries(mapped)) {
    assert.ok(PIPELINES.some((pipeline) => pipeline.id === id));
    assert.equal(state.status, pipelineCapabilityStatus(id));
    assert.equal(state.runnable, (USER_RUNNABLE_PIPELINE_IDS as readonly string[]).includes(id));
  }
  assert.equal(Object.keys(mapped).length, 5);
});

test("pipeline references switch details and paginate module references in both locales", async () => {
  const dom = new JSDOM("<!doctype html><div id='root'></div>", { url: "http://localhost/workbench/pipelines", pretendToBeVisual: true });
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = dom.window; g.document = dom.window.document; g.HTMLElement = dom.window.HTMLElement;
  g.self = dom.window; g.localStorage = dom.window.localStorage; g.IS_REACT_ACT_ENVIRONMENT = true;
  g.ResizeObserver = class { observe() {} disconnect() {} };
  Object.defineProperty(g, "navigator", { configurable: true, value: dom.window.navigator });
  const { createRoot } = await import("react-dom/client");
  const { LocaleProvider } = await import("../src/lib/i18n");
  const { PipelinesView } = await import("../src/components/workbench/biomni/PipelinesView");
  const { WhatsNewView } = await import("../src/components/workbench/biomni/WhatsNewView");
  const { SkillsView } = await import("../src/components/workbench/biomni/SkillsView");
  const container = document.getElementById("root")!;
  const root = createRoot(container);
  try {
    for (const locale of ["zh", "en"] as const) {
      const statuses = {
        "bulk-rnaseq-v1": { status: "demo" as const, runnable: true },
        "bulk-rnaseq-fastq-v1": { status: "configured" as const, runnable: true },
        "scrna-seq-v1": { status: "stub" as const, runnable: false },
        "chipseq-v1": { status: "live" as const, runnable: false },
        "atac-bulk-v1": { status: "coming_soon" as const, runnable: false },
      };
      await act(async () => { root.render(withAppRouter(React.createElement(LocaleProvider, { key: locale, initialLocale: locale }, React.createElement(PipelinesView, { relatedStatus: statuses })))); });
      for (const id of ["pipeline-from-analysis", "pipeline-module-author", "pipeline-hpc-validate"]) {
        assert.ok(getBioAgentSkillMeta(id));
        assert.ok(container.querySelector(`a[href="/workbench/skills/${id}"]`));
      }
      for (const item of PIPELINE_REFERENCES) {
        // 卡片按钮的文案是 id + description 两段，不是单个 title；按 aria-label 前缀找。
        const button = container.querySelector<HTMLButtonElement>(`button[aria-label^="${item.id} "]`);
        assert.ok(button, `missing ${item.id} in ${locale}`);
        await act(async () => { button.click(); });
        assert.match(container.textContent ?? "", new RegExp(item.id, "i"));
        assert.equal(container.querySelector(`a[href="${pipelineIO[item.id].sourceUrl}"]`) !== null, true);
        if (item.related.length) assert.match(container.textContent ?? "", locale === "zh" ? /目录状态/ : /Catalog status/);
      }
      const moduleTab = [...container.querySelectorAll("[role=tab]")].find((node) => node.textContent?.trim() === (locale === "zh" ? "模块" : "Modules")) as HTMLButtonElement;
      await act(async () => { moduleTab.click(); });
      assert.match(container.textContent ?? "", /aardvark\/compare/);
      const next = [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === (locale === "zh" ? "下一页" : "Next"));
      assert.ok(next);
      await act(async () => { next.click(); });
      assert.match(container.textContent ?? "", /ampcombi/);
      assert.doesNotMatch(container.textContent ?? "", /aardvark\/compare/);
      await act(async () => { root.render(withAppRouter(React.createElement(LocaleProvider, { key: `${locale}-news`, initialLocale: locale }, React.createElement(WhatsNewView)))); });
      // W5：更新说明就地弹窗，关闭后回原页 —— 不再把用户送进 /new（那条路径
      // 会把正在做的事情丢掉），也不再有指向 /workbench/whats-new 的死链。
      assert.ok(container.querySelector('[role="dialog"][aria-label="What\'s New"]'), "update dialog must render in place");
      assert.equal(container.querySelector('a[href="/new"]'), null, "the dialog must not route away to /new");
      assert.equal(container.querySelector('a[href="/workbench/whats-new"]'), null, "no dead whats-new route");
      const nextNews = container.querySelector<HTMLButtonElement>(`button[aria-label="${locale === "zh" ? "下一页" : "Next page"}"]`);
      if (nextNews && !nextNews.disabled) await act(async () => { nextNews.click(); });
      await act(async () => { root.render(withAppRouter(React.createElement(LocaleProvider, { key: `${locale}-skills`, initialLocale: locale }, React.createElement(SkillsView)))); });
      assert.match(container.textContent ?? "", locale === "zh" ? /上传技能/ : /Upload skill/i);
      assert.match(container.textContent ?? "", locale === "zh" ? /暂不可用/ : /Not available yet/i);
    }
  } finally {
    await act(async () => { root.unmount(); });
    dom.window.close();
  }
});
