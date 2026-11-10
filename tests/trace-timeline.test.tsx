import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { TraceTimeline, traceCodeLanguage, type TraceEvent } from "../src/components/workbench/biomni/trace-timeline";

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
  const html = renderToStaticMarkup(<TraceTimeline events={EVENTS} />);
  assert.ok(html.includes(">Thinking<") || html.includes(">思考<"), "thinking header");
  assert.ok(html.includes(">Observation<") || html.includes(">观察<"), "observation header");
  assert.ok(html.includes(">PYTHON<"), "python execute header");
  assert.ok(html.includes(">R<"), "R execute header");
  assert.ok(html.includes(">BASH<"), "bash execute header");
  assert.ok(html.includes("Round 1") || html.includes("第 1 轮"), "round chip is one-based");
  assert.ok(html.includes("Round 2") || html.includes("第 2 轮"), "second round chip");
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
