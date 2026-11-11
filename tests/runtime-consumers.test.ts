import { test } from "node:test";
import assert from "node:assert/strict";
import { docsHref } from "../src/lib/runtime/docs-href";
import { pickTraceEvents } from "../src/lib/agent/biomni/trace-source";

test("docs href keeps relative and absolute bases usable", () => {
  assert.equal(docsHref("/docs"), "/docs");
  assert.equal(docsHref("/docs", "api"), "/docs/api");
  assert.equal(docsHref("/docs/", "/api"), "/docs/api");
  assert.equal(docsHref("https://docs.example.com/bio/", "api"), "https://docs.example.com/bio/api");
  assert.equal(docsHref("https://docs.example.com/bio"), "https://docs.example.com/bio");
});

test("docs href falls back to /docs when the base is blank", () => {
  assert.equal(docsHref(""), "/docs");
  assert.equal(docsHref("   ", "faq"), "/docs/faq");
});

test("session detail source prefers the stream the switch names", () => {
  const both = { a1Events: [{ type: "thinking" }], traceEvents: [{ kind: "thinking" }] };
  assert.deepEqual(pickTraceEvents(both, "a1"), [{ type: "thinking" }]);
  assert.deepEqual(pickTraceEvents(both, "trace"), [{ kind: "thinking" }]);
});

test("session detail source falls back when its preferred stream is empty", () => {
  const onlyTrace = { a1Events: [], traceEvents: [{ kind: "thinking" }] };
  const onlyA1 = { a1Events: [{ type: "thinking" }], traceEvents: [] };
  assert.deepEqual(pickTraceEvents(onlyTrace, "a1"), [{ kind: "thinking" }]);
  assert.deepEqual(pickTraceEvents(onlyA1, "trace"), [{ type: "thinking" }]);
  assert.deepEqual(pickTraceEvents({}, "a1"), []);
  assert.deepEqual(pickTraceEvents({}, "trace"), []);
});
