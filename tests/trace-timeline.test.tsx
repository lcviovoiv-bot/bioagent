import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  ChatTraceSteps,
  compactChatTraceSteps,
  formatDurationMs,
  toolStepTitle,
  TraceTimeline,
  traceCodeLanguage,
  type TraceEvent,
} from "../src/components/workbench/biomni/trace-timeline";
import { LocaleProvider } from "../src/lib/i18n";

const EVENTS: TraceEvent[] = [
  { kind: "thinking", round: 0, text: "I should load the CSV first." },
  { kind: "execute", round: 0, text: "import pandas as pd\ndf = pd.read_csv('demo_deg.csv')" },
  {
    kind: "observation",
    round: 0,
    text: "[exec]\nFileNotFoundError: [Errno 2] No such file or directory: 'demo_deg.csv'",
  },
  { kind: "execute", round: 1, text: "#!R\nlibrary(ggplot2)" },
  { kind: "execute", round: 1, text: "#!BASH\nls -la /var/lib/biomni-kernel" },
  { kind: "answer", round: 2, text: "Done." },
];

test("traceCodeLanguage follows the upstream execute marker", () => {
  assert.equal(traceCodeLanguage("import pandas as pd"), "PYTHON");
  assert.equal(traceCodeLanguage("#!R\nlibrary(ggplot2)"), "R");
  assert.equal(traceCodeLanguage("  #!BASH\nls -la"), "BASH");
  // The marker is case-insensitive and must sit at the head of the block.
  assert.equal(traceCodeLanguage("#!r\nx <- 1"), "R");
  assert.equal(traceCodeLanguage("print('#!R')"), "PYTHON");
});

test("every step card is folded by default", () => {
  const html = renderToStaticMarkup(<TraceTimeline events={EVENTS} />);
  assert.equal(/<details[^>]*\sopen(?:=|\s|>)/.test(html), false, "no <details> should carry the open attribute");
  assert.equal((html.match(/data-collapsed="true"/g) ?? []).length, 5, "thinking + 3 execute + observation fold");
});

test("step headers keep the upstream labels and Round chip", () => {
  const router = {} as NonNullable<React.ContextType<typeof AppRouterContext>>;
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <LocaleProvider initialLocale="en"><TraceTimeline events={EVENTS} /></LocaleProvider>
    </AppRouterContext.Provider>,
  );
  assert.ok(html.includes(">Thinking<"), "thinking header");
  assert.ok(html.includes(">Observation<"), "observation header");
  assert.ok(html.includes(">PYTHON<"), "python execute header");
  assert.ok(html.includes(">R<"), "R execute header");
  assert.ok(html.includes(">BASH<"), "bash execute header");
  assert.ok(html.includes("Round 1"), "round chip is one-based");
  assert.ok(html.includes("Round 2"), "second round chip");
  const chinese = renderToStaticMarkup(<TraceTimeline events={EVENTS} />);
  assert.ok(chinese.includes(">观察<"));
  assert.ok(chinese.includes("第 1 轮"));
});

test("payloads are printed verbatim inside the folded body", () => {
  const html = renderToStaticMarkup(<TraceTimeline events={EVENTS} />);
  // The observation text is the upstream inner text; kernel paths are not rewritten.
  assert.ok(html.includes("FileNotFoundError"));
  assert.ok(html.includes("/var/lib/biomni-kernel"));
  assert.ok(html.includes("pd.read_csv(&#x27;demo_deg.csv&#x27;)") || html.includes("pd.read_csv('demo_deg.csv')"));
});

test("the final answer stays visible, it is the turn's result", () => {
  const html = renderToStaticMarkup(<TraceTimeline events={EVENTS} />);
  assert.ok(html.includes('data-trace-step="answer"'));
  assert.ok(html.includes(">Done.<"));
});

test("formatDurationMs and toolStepTitle stay Biomni-readable", () => {
  assert.equal(formatDurationMs(850), "850ms");
  assert.equal(formatDurationMs(1_250), "1.3s");
  assert.equal(formatDurationMs(12_500), "13s");
  assert.equal(toolStepTitle("run_python_repl", "en"), "Run python repl");
  assert.ok(toolStepTitle("ask_clarification", "zh").length > 0);
});

test("compactChatTraceSteps merges tool_call + tool_result into one row", () => {
  const steps = compactChatTraceSteps([
    { kind: "thinking", round: 0, text: "  load counts  " },
    { kind: "tool", round: 0, name: "run_python_repl", args: "print(1)", status: "running" },
    { kind: "tool_result", round: 0, name: "run_python_repl", text: "1", durationMs: 1200 },
    { kind: "tool_result", round: 1, name: "orphan_tool", text: "late", isError: true, durationMs: 40 },
  ]);
  assert.equal(steps.length, 3);
  assert.deepEqual(steps[0], { kind: "thinking", round: 0, text: "load counts" });
  assert.equal(steps[1].kind, "tool");
  if (steps[1].kind === "tool") {
    assert.equal(steps[1].status, "done");
    assert.equal(steps[1].durationMs, 1200);
    assert.equal(steps[1].text, "1");
  }
  assert.equal(steps[2].kind, "tool");
  if (steps[2].kind === "tool") {
    assert.equal(steps[2].status, "error");
    assert.equal(steps[2].name, "orphan_tool");
  }
});

test("compactChatTraceSteps keeps kernel execute + observation in the chat process list", () => {
  const steps = compactChatTraceSteps([
    { kind: "thinking", round: 0, text: "先看矩阵形状" },
    { kind: "execute", round: 0, text: "import pandas as pd\ndf = pd.read_csv('airway_rawcounts.csv')\nprint(df.shape)" },
    { kind: "observation", round: 0, text: "(1410, 8)" },
    { kind: "execute", round: 1, text: "#!R\ndim(counts)" },
  ]);
  assert.equal(steps.length, 3);
  assert.deepEqual(steps[0], { kind: "thinking", round: 0, text: "先看矩阵形状" });
  assert.equal(steps[1].kind, "tool");
  if (steps[1].kind === "tool") {
    assert.equal(steps[1].name, "execute");
    assert.equal(steps[1].title, "PYTHON");
    assert.equal(steps[1].status, "done");
    assert.match(steps[1].args ?? "", /read_csv/);
    assert.equal(steps[1].text, "(1410, 8)");
  }
  assert.equal(steps[2].kind, "tool");
  if (steps[2].kind === "tool") {
    assert.equal(steps[2].name, "execute");
    assert.equal(steps[2].title, "R");
    assert.equal(steps[2].status, "running");
  }

  const router = {} as NonNullable<React.ContextType<typeof AppRouterContext>>;
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <LocaleProvider initialLocale="zh">
        <ChatTraceSteps
          events={[
            { kind: "thinking", round: 0, text: "先看矩阵形状" },
            { kind: "execute", round: 0, text: "print(1)" },
            { kind: "observation", round: 0, text: "1" },
          ]}
          defaultOpen
        />
      </LocaleProvider>
    </AppRouterContext.Provider>,
  );
  assert.match(html, /data-chat-trace-steps="true"/);
  assert.match(html, /先看矩阵形状/);
  assert.match(html, /data-tool-name="execute"/);
  assert.match(html, /PYTHON/);
  assert.match(html, />1</);
});

test("ChatTraceSteps renders open thinking notes and tool rows by default", () => {
  const router = {} as NonNullable<React.ContextType<typeof AppRouterContext>>;
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <LocaleProvider initialLocale="zh">
        <ChatTraceSteps
          thoughtSeconds={12}
          events={[
            { kind: "thinking", round: 0, text: "先读矩阵" },
            { kind: "tool", round: 0, name: "run_python_repl", title: "Python", status: "done", durationMs: 1500 },
          ]}
        />
      </LocaleProvider>
    </AppRouterContext.Provider>,
  );
  assert.match(html, /data-chat-trace-steps="true"/);
  assert.match(html, /思考了 12 秒 · 隐藏轨迹/);
  assert.match(html, /先读矩阵/);
  assert.match(html, /data-trace-step="tool"/);
  assert.match(html, /Python/);
  assert.match(html, /1\.5s/);
  assert.match(html, /<details[^>]*\sopen(?:=|\s|>)/);
});

test("toolStepTitle maps list_uploaded_files to the Biomni Lab wording", () => {
  assert.equal(toolStepTitle("list_uploaded_files", "en"), "Check for user-uploaded data files");
  assert.equal(toolStepTitle("list_uploaded_files", "zh"), "检查用户上传的数据文件");
  assert.equal(formatDurationMs(307), "307ms");
});

test("ChatTraceSteps shows a thinking note and a tool row with duration", () => {
  const events: TraceEvent[] = [
    { kind: "thinking", round: 0, text: "I should inspect the workspace files first." },
    {
      kind: "tool",
      round: 0,
      name: "list_uploaded_files",
      status: "running",
    },
    {
      kind: "tool_result",
      round: 0,
      name: "list_uploaded_files",
      text: "{\"files\":[]}",
      durationMs: 307,
    },
  ];
  assert.deepEqual(
    compactChatTraceSteps(events).map((step) => step.kind),
    ["thinking", "tool"],
  );
  const merged = compactChatTraceSteps(events).find((step) => step.kind === "tool");
  assert.ok(merged && merged.kind === "tool");
  assert.equal(merged.durationMs, 307);
  assert.equal(merged.status, "done");

  const router = {} as NonNullable<React.ContextType<typeof AppRouterContext>>;
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <LocaleProvider initialLocale="en">
        <ChatTraceSteps events={events} defaultOpen />
      </LocaleProvider>
    </AppRouterContext.Provider>,
  );
  assert.ok(html.includes('data-chat-trace-steps="true"'));
  assert.ok(html.includes("Hide traces"), "default-open summary uses Hide traces");
  assert.ok(html.includes("I should inspect the workspace files first."));
  assert.ok(html.includes("Check for user-uploaded data files"));
  assert.ok(html.includes("307ms"));
  assert.ok(html.includes('data-tool-name="list_uploaded_files"'));
  assert.ok(/\sopen(?:=|\s|>)/.test(html), "chat steps start expanded");
});
