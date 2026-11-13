import React from "react";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PanelStateView,
  panelViewState,
} from "../src/components/workbench/biomni/PanelState";
import {
  DockPanel,
  computeJobsFromPayload,
  notesStorageKey,
  readStoredNote,
  type PanelLoadState,
} from "../src/components/workbench/biomni/BiomniWorkbench";
import type { MessageKey } from "../src/lib/i18n/messages";

/**
 * ui.state.right-panel-tabs —— 待办/结果/计算/笔记的 loading/empty/error +
 * retry。这里验证纯状态推导与真实 SSR DOM；网络接线由组件状态机本身覆盖，
 * 不启动浏览器。
 */
describe("panelViewState — loading wins, then error, then empty/ready", () => {
  it("keeps loading ahead of stale errors and data", () => {
    assert.equal(panelViewState({ loading: true, error: "HTTP 500", count: 3 }), "loading");
    assert.equal(panelViewState({ loading: true, error: null, count: 0 }), "loading");
  });

  it("shows error before empty and keeps cached data out of the empty branch", () => {
    assert.equal(panelViewState({ loading: false, error: "HTTP 500", count: 0 }), "error");
    assert.equal(panelViewState({ loading: false, error: "network", count: 4 }), "error");
  });

  it("distinguishes empty from ready only by count", () => {
    assert.equal(panelViewState({ loading: false, error: null, count: 0 }), "empty");
    assert.equal(panelViewState({ loading: false, error: null, count: 1 }), "ready");
  });
});

describe("PanelStateView — captured loading / empty / error DOM", () => {
  it("loading is a polite status with a spinner and no retry button", () => {
    const html = renderToStaticMarkup(
      <PanelStateView state="loading" title="正在加载…" hint="请稍候" />,
    );
    assert.match(html, /data-panel-state="loading"/);
    assert.match(html, /role="status"/);
    assert.match(html, /aria-live="polite"/);
    assert.match(html, /aria-busy="true"/);
    assert.match(html, /animate-spin/);
    assert.doesNotMatch(html, /data-panel-retry/);
  });

  it("error is an assertive alert with detail and a working retry affordance", () => {
    const html = renderToStaticMarkup(
      <PanelStateView
        state="error"
        title="结果加载失败"
        hint="请检查网络后重试。"
        detail="HTTP 500"
        retryLabel="重试"
        onRetry={() => undefined}
      />,
    );
    assert.match(html, /data-panel-state="error"/);
    assert.match(html, /role="alert"/);
    assert.match(html, /aria-live="assertive"/);
    assert.match(html, /结果加载失败/);
    assert.match(html, /HTTP 500/);
    assert.match(html, /data-panel-retry="true"/);
    assert.match(html, /重试/);
  });

  it("retrying disables the button, exposes aria-busy and swaps the label", () => {
    const html = renderToStaticMarkup(
      <PanelStateView
        state="error"
        title="计算资源加载失败"
        retryLabel="重试"
        retryingLabel="正在重试…"
        retrying
        onRetry={() => undefined}
      />,
    );
    assert.match(html, /disabled=""/);
    assert.match(html, /aria-busy="true"/);
    assert.match(html, /正在重试…/);
  });

  it("error without a retry label does not render a dead button", () => {
    const html = renderToStaticMarkup(
      <PanelStateView state="error" title="笔记加载失败" onRetry={() => undefined} />,
    );
    assert.doesNotMatch(html, /data-panel-retry/);
  });

  it("empty uses the captured title/hint and never a retry control", () => {
    const html = renderToStaticMarkup(
      <PanelStateView
        state="empty"
        title="暂无结果"
        hint="文件将显示在此处"
        image="/lines.png"
        imageAlt="No results"
        retryLabel="重试"
        onRetry={() => undefined}
      />,
    );
    assert.match(html, /data-panel-state="empty"/);
    assert.match(html, /role="status"/);
    assert.match(html, /暂无结果/);
    assert.match(html, /文件将显示在此处/);
    // Archive empty Results chrome: p-4, muted stack, img w-24 h-24 mb-3 opacity-50, hint mt-1.
    assert.match(html, /justify-center p-4/);
    assert.match(html, /text-muted-foreground/);
    assert.match(html, /mb-3 h-24 w-24 opacity-50/);
    assert.match(html, /mt-1 text-xs/);
    assert.doesNotMatch(html, /data-panel-retry/);
  });
});

describe("computeJobsFromPayload — malformed payloads cannot crash the compute panel", () => {
  it("keeps only rows with a usable id and defaults missing fields", () => {
    const jobs = computeJobsFromPayload({
      jobs: [
        { id: "job_1", status: "running", planId: "plan_1" },
        { id: "", status: "queued" },
        { status: "queued" },
        null,
        "nope",
        { id: "job_2" },
      ],
    });
    assert.deepEqual(jobs, [
      { id: "job_1", status: "running", planId: "plan_1" },
      { id: "job_2", status: "unknown", planId: "" },
    ]);
  });

  it("returns [] for missing/not-array/non-object payloads", () => {
    assert.deepEqual(computeJobsFromPayload(null), []);
    assert.deepEqual(computeJobsFromPayload({}), []);
    assert.deepEqual(computeJobsFromPayload({ jobs: {} }), []);
    assert.deepEqual(computeJobsFromPayload("jobs"), []);
  });
});

describe("notes storage — per-conversation key and safe reads", () => {
  it("encodes the conversation id so keys cannot collide with separators", () => {
    assert.equal(notesStorageKey("a/b"), "bioagent.notes.a%2Fb");
    assert.equal(notesStorageKey("sess_1"), "bioagent.notes.sess_1");
  });

  it("treats a missing note as empty text", () => {
    assert.equal(readStoredNote({ getItem: () => null }, "k"), "");
    assert.equal(readStoredNote({ getItem: () => "# note" }, "k"), "# note");
  });
});

const EMPTY_BY_PANEL = {
  todo: {
    titleKey: "panel.emptyTodo" as MessageKey,
    hintKey: "panel.emptyTodoHint" as MessageKey,
  },
  results: {
    titleKey: "panel.emptyResults" as MessageKey,
    hintKey: "panel.emptyResultsHint" as MessageKey,
  },
  compute: {
    titleKey: "panel.emptyCompute" as MessageKey,
    hintKey: "panel.emptyComputeHint" as MessageKey,
  },
  notes: {
    titleKey: "panel.emptyNotes" as MessageKey,
    hintKey: "panel.emptyNotesHint" as MessageKey,
  },
};

function dock(overrides: {
  panelKey?: "todo" | "results" | "compute" | "notes";
  files?: { id: string; name: string; relPath: string; time: string }[];
  todoState?: PanelLoadState;
  resultsState?: PanelLoadState;
  computeState?: PanelLoadState;
  jobs?: { id: string; status: string; planId: string }[];
}) {
  return renderToStaticMarkup(
    <DockPanel
      index={0}
      panelKey={overrides.panelKey ?? "results"}
      files={overrides.files ?? []}
      userId=""
      empty={EMPTY_BY_PANEL[overrides.panelKey ?? "results"]}
      conversationId="sess_test"
      todoState={overrides.todoState ?? { status: "ready", error: null }}
      resultsState={overrides.resultsState ?? { status: "ready", error: null }}
      computeState={overrides.computeState ?? { status: "ready", error: null }}
      jobs={overrides.jobs ?? []}
      onRetryTodo={() => undefined}
      onRetryResults={() => undefined}
      onRetryCompute={() => undefined}
      onDeleteFile={() => undefined}
      onPreviewFile={() => undefined}
      onRefresh={() => Promise.resolve()}
      onClose={() => undefined}
    />,
  );
}

describe("DockPanel — each right-rail panel actually renders its load state", () => {
  it("results: loading, error+retry, empty and ready are distinct DOM states", () => {
    const loading = dock({ resultsState: { status: "loading", error: null } });
    assert.match(loading, /data-panel-state="loading"/);
    assert.match(loading, /正在加载…/);

    const error = dock({ resultsState: { status: "error", error: "HTTP 500" } });
    assert.match(error, /data-panel-state="error"/);
    assert.match(error, /结果加载失败/);
    assert.match(error, /HTTP 500/);
    assert.match(error, /data-panel-retry="true"/);

    const empty = dock({ resultsState: { status: "ready", error: null } });
    assert.match(empty, /data-panel-state="empty"/);
    assert.match(empty, /暂无结果/);

    const ready = dock({
      files: [{ id: "f1", name: "airway.h5ad", relPath: "airway.h5ad", time: "now" }],
      resultsState: { status: "ready", error: null },
    });
    assert.doesNotMatch(ready, /data-panel-state=/);
    assert.match(ready, /airway\.h5ad/);
  });

  it("results keep cached files visible when a refresh fails", () => {
    const html = dock({
      files: [{ id: "f1", name: "cached.csv", relPath: "cached.csv", time: "now" }],
      resultsState: { status: "error", error: "HTTP 500" },
    });
    assert.match(html, /cached\.csv/);
    assert.match(html, /role="alert"/);
    assert.match(html, /结果加载失败/);
    assert.match(html, /data-panel-retry="true"/);
  });

  it("todo: loading/error/empty follow the conversation load", () => {
    const loading = dock({ panelKey: "todo", todoState: { status: "loading", error: null } });
    assert.match(loading, /data-panel-state="loading"/);
    assert.match(loading, /正在加载…/);

    const error = dock({ panelKey: "todo", todoState: { status: "error", error: "HTTP 401" } });
    assert.match(error, /data-panel-state="error"/);
    assert.match(error, /待办加载失败/);
    assert.match(error, /data-panel-retry="true"/);

    const empty = dock({ panelKey: "todo" });
    assert.match(empty, /data-panel-state="empty"/);
    assert.match(empty, /暂无待办列表/);
    // Archive Todo empty: absolute inset-0 … p-4 + flashlight.
    assert.match(empty, /absolute inset-0/);
    assert.match(empty, /flashlight\.png/);
    assert.match(empty, /justify-center p-4/);
  });

  it("compute: loading and error render above the captured tab bodies", () => {
    const loading = dock({ panelKey: "compute", computeState: { status: "loading", error: null } });
    assert.match(loading, /data-panel-state="loading"/);
    assert.match(loading, /正在加载计算资源…/);

    const error = dock({ panelKey: "compute", computeState: { status: "error", error: "HTTP 503" } });
    assert.match(error, /data-panel-state="error"/);
    assert.match(error, /计算资源加载失败/);
    assert.match(error, /data-panel-retry="true"/);

    const empty = dock({ panelKey: "compute", computeState: { status: "ready", error: null } });
    assert.match(empty, /worker-0/);
    assert.match(empty, /已休眠/);
    assert.doesNotMatch(empty, /data-panel-state=/);
  });

  it("notes start in the loading state until the local note is read", () => {
    const html = dock({ panelKey: "notes" });
    assert.match(html, /data-panel-state="loading"/);
    assert.match(html, /正在加载…/);
  });
});
