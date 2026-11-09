import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseResultId,
  resultFilesForMessage,
  resultIdFor,
  resultsList,
} from "../src/lib/api-keys/results";

const AT = new Date("2026-11-09T12:00:00.000Z");

test("result ids round-trip through message id and index", () => {
  assert.equal(resultIdFor("msg_abc", 0), "msg_abc:0");
  assert.deepEqual(parseResultId("msg_abc:3"), { messageId: "msg_abc", index: 3 });
  assert.equal(parseResultId("msg_abc"), null);
  assert.equal(parseResultId("msg_abc:x"), null);
  assert.equal(parseResultId(":1"), null);
});

test("result files are projected from the payload artifacts", () => {
  const payload = JSON.stringify({
    artifacts: [
      { name: "umap.png", href: "/api/files/f1" },
      { name: "notes.md", href: "/api/files/f2" },
      { name: "ignored", href: "https://evil.example/x" },
    ],
  });
  const files = resultFilesForMessage({ id: "m1", payload, createdAt: AT });
  assert.equal(files.length, 2);
  assert.deepEqual(files[0], {
    type: "result_file",
    result_id: "m1:0",
    name: "umap.png",
    size_bytes: null,
    mime_type: null,
    message_id: "m1",
    created_at: "2026-11-09T12:00:00.000Z",
    download_url: "/api/files/f1",
    ai_disclosure: null,
  });
  assert.equal(files[1].result_id, "m1:1");
});

test("AI-marked messages tag their result files", () => {
  const payload = JSON.stringify({ artifacts: [{ name: "a", href: "/api/files/x" }] });
  const files = resultFilesForMessage({ id: "m2", payload, createdAt: AT, aiDisclosure: "ai-generated" });
  assert.equal(files[0].ai_disclosure?.is_ai_generated, true);
  assert.equal(files[0].ai_disclosure?.generator, "bioagent");
});

test("malformed payloads produce no result files", () => {
  assert.deepEqual(resultFilesForMessage({ id: "m3", payload: "not json", createdAt: AT }), []);
  assert.deepEqual(resultFilesForMessage({ id: "m4", payload: "{}", createdAt: AT }), []);
  assert.deepEqual(resultFilesForMessage({ id: "m5", payload: '{"artifacts":"nope"}', createdAt: AT }), []);
});

test("result lists report cursors and has_more", () => {
  const payload = JSON.stringify({
    artifacts: [
      { name: "a", href: "/api/files/a" },
      { name: "b", href: "/api/files/b" },
    ],
  });
  const rows = resultFilesForMessage({ id: "m1", payload, createdAt: AT });
  assert.deepEqual(resultsList(rows, true), {
    type: "list",
    data: rows,
    has_more: true,
    first_id: "m1:0",
    last_id: "m1:1",
  });
  assert.deepEqual(resultsList([], false), { type: "list", data: [], has_more: false, first_id: null, last_id: null });
});
