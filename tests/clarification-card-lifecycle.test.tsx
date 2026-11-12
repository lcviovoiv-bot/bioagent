import React, { act } from "react";
import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import type { ClarificationCard, ClarificationState, ClarificationSubmission } from "../src/lib/agent/clarification-contract";

let dom: import("jsdom").JSDOM;
let createRoot: typeof import("react-dom/client").createRoot;
let CardView: typeof import("../src/components/workbench/biomni/BiomniWorkbench").ClarificationCardView;
const globals = ["window", "document", "navigator", "HTMLElement", "IS_REACT_ACT_ENVIRONMENT"];
const previous = new Map<string, PropertyDescriptor | undefined>();

before(async () => {
  const { JSDOM } = await import("jsdom");
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/workbench" });
  const values: Record<string, unknown> = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const key of globals) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: values[key] });
  }
  ({ createRoot } = await import("react-dom/client"));
  ({ ClarificationCardView: CardView } = await import("../src/components/workbench/biomni/BiomniWorkbench"));
});

after(() => {
  dom?.window.close();
  for (const key of globals) {
    const descriptor = previous.get(key);
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function card(id: string): ClarificationCard {
  return {
    kind: "clarification", version: 1, id, title: `Card ${id}`,
    questions: [{ id: "source", title: "Source", type: "single", required: true, allowCustomAnswer: false,
      options: [{ id: "counts", label: "Counts" }, { id: "fastq", label: "FASTQ" }] }],
  };
}

async function mount(t: import("node:test").TestContext) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const submissions: ClarificationSubmission[] = [];
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const render = async (definition: ClarificationCard, state?: ClarificationState, error?: string) => {
    await act(async () => root.render(<CardView card={definition} state={state} error={error}
      onSubmit={(submission) => submissions.push(submission)} />));
  };
  const button = (label: string) => {
    const found = [...container.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === label);
    assert.ok(found, `button ${label} exists`);
    return found;
  };
  /** Catalog option radios (Biomni intake rows), matched by visible label text. */
  const option = (label: string) => {
    const found = [...container.querySelectorAll('input[type="radio"]')].find((entry) => {
      const host = entry.closest("label");
      return host?.textContent?.replace(/\s+/g, " ").trim().startsWith(label);
    }) as HTMLInputElement | undefined;
    assert.ok(found, `option ${label} exists`);
    return found;
  };
  const clickOption = async (label: string) => {
    await act(async () => option(label).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
  };
  const clickButton = async (label: string) => {
    await act(async () => button(label).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
  };
  return { container, render, button, option, clickOption, clickButton, submissions };
}

it("changing card identity clears answers and creates a new submission identity", async (t) => {
  const view = await mount(t);
  await view.render(card("card-a"));
  await view.clickOption("Counts");
  await view.clickButton("提交");
  assert.equal(view.submissions.length, 1);
  await view.render(card("card-b"));
  assert.equal(view.option("Counts").checked, false);
  assert.equal(view.button("提交").disabled, true);
  await view.clickOption("FASTQ");
  await view.clickButton("提交");
  assert.equal(view.submissions[1]?.cardId, "card-b");
  assert.notEqual(view.submissions[1]?.submissionId, view.submissions[0]?.submissionId);
  assert.deepEqual(view.submissions[1]?.answers, [{ questionId: "source", optionIds: ["fastq"] }]);
});

it("retrying the same card after failure retains its draft and submission identity", async (t) => {
  const view = await mount(t);
  const definition = card("card-retry");
  await view.render(definition, { cardId: definition.id, status: "pending" });
  await view.clickOption("Counts");
  await view.clickButton("提交");
  await view.render(definition, { cardId: definition.id, status: "pending" }, "Request failed");
  assert.equal(view.option("Counts").checked, true);
  await view.clickButton("提交");
  assert.equal(view.submissions.length, 2);
  assert.deepEqual(view.submissions[1], view.submissions[0]);
});

it("incoming processing state displays the validated server snapshot and disables answer editing", async (t) => {
  const view = await mount(t);
  const definition = card("card-processing");
  await view.render(definition, { cardId: definition.id, status: "pending" });
  await view.clickOption("Counts");
  const retrySubmission = { cardId: definition.id, submissionId: "server-attempt",
    answers: [{ questionId: "source", optionIds: ["fastq"] }] };
  await view.render(definition, { cardId: definition.id, status: "processing", submissionId: retrySubmission.submissionId,
    retrySubmission });
  assert.equal(view.option("Counts").checked, false);
  assert.equal(view.option("FASTQ").checked, true);
  const retryButton = view.button("重试处理");
  assert.equal(retryButton.disabled, false);
  assert.ok([...view.container.querySelectorAll("button")].every((button) => button === retryButton || button.disabled));
  assert.ok([...view.container.querySelectorAll('input[type="radio"]')].every((input) => input.disabled));
  assert.equal(view.container.querySelector('[data-clarification-status]')?.getAttribute("data-clarification-status"), "processing");
  await view.clickOption("Counts");
  assert.equal(view.submissions.length, 0);
  await view.clickButton("重试处理");
  assert.deepEqual(view.submissions, [retrySubmission]);

  await view.render(definition, { cardId: definition.id, status: "processing", submissionId: retrySubmission.submissionId });
  assert.ok([...view.container.querySelectorAll("button")].every((button) => button.disabled));
  assert.equal(view.option("FASTQ").checked, false);
});

it("mismatched card metadata cannot expose another card's answers or allow submission", async (t) => {
  const view = await mount(t);
  const definition = card("current-card");
  await view.render(definition, { cardId: "other-card", status: "submitted",
    answers: [{ questionId: "source", optionIds: ["counts"] }] });
  assert.equal(view.option("Counts").checked, false);
  assert.ok([...view.container.querySelectorAll("button")].every((button) => button.disabled));
  assert.ok([...view.container.querySelectorAll('input[type="radio"]')].every((input) => input.disabled));
  assert.equal(view.container.querySelector('[data-clarification-status]')?.getAttribute("data-clarification-status"), "superseded");
  await view.render(definition, { cardId: "other-card", status: "pending" });
  assert.ok([...view.container.querySelectorAll("button")].every((button) => button.disabled));
  assert.equal(view.submissions.length, 0);
});

it("remounting a processing card preserves read-only answers and the validated retry", async (t) => {
  const view = await mount(t);
  const definition = card("card-reload");
  const submissionId = "already-claimed";
  await view.render(definition, { cardId: definition.id, status: "processing", submissionId,
    retrySubmission: { cardId: definition.id, submissionId, answers: [{ questionId: "source", optionIds: ["counts"] }] } });
  assert.equal(view.option("Counts").checked, true);
  const retryButton = view.button("重试处理");
  assert.equal(retryButton.disabled, false);
  assert.ok([...view.container.querySelectorAll("button")].every((button) => button === retryButton || button.disabled));
  assert.equal(view.submissions.length, 0);
});
