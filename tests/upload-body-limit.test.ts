import assert from "node:assert/strict";
import { test } from "node:test";
import { readBodyBuffer } from "../src/lib/uploads/session";

function streamed(chunks: Uint8Array[], onCancel: () => void | Promise<void>) {
  let pulls = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulls === chunks.length) controller.close();
      else controller.enqueue(chunks[pulls++]!);
    },
    cancel: onCancel,
  }, { highWaterMark: 0 });
  const req = new Request("http://localhost/upload", {
    method: "PUT", body: stream, duplex: "half",
  } as RequestInit);
  return { req, pulls: () => pulls };
}

test("accepts an exact-limit streamed body and preserves its bytes", async () => {
  const { req } = streamed([Buffer.from("ab"), Buffer.from("cd")], () => {});
  assert.deepEqual(await readBodyBuffer(req, 4), Buffer.from("abcd"));
});

test("stops and cancels as soon as a streamed body exceeds the limit", async () => {
  let cancelled = false;
  const stream = streamed([Buffer.from("abc"), Buffer.from("de"), Buffer.from("later")], () => { cancelled = true; });
  await assert.rejects(readBodyBuffer(stream.req, 4), { name: "UploadError", status: 400 });
  assert.equal(stream.pulls(), 2);
  assert.equal(cancelled, true);
});

test("oversized first chunk is rejected without reading the next chunk", async () => {
  let cancelled = false;
  const stream = streamed([Buffer.from("abcde"), Buffer.from("later")], () => { cancelled = true; });
  await assert.rejects(readBodyBuffer(stream.req, 4), { name: "UploadError", status: 400 });
  assert.equal(stream.pulls(), 1);
  assert.equal(cancelled, true);
});

test("a rejected cancellation does not replace the size error", async () => {
  const stream = streamed([Buffer.from("abcde")], () => Promise.reject(new Error("cancel failed")));
  await assert.rejects(readBodyBuffer(stream.req, 4), { name: "UploadError", status: 400 });
});

test("a pending cancellation does not delay the size error", { timeout: 2000 }, async () => {
  const stream = streamed([Buffer.from("abcde")], () => new Promise<void>(() => {}));
  await assert.rejects(readBodyBuffer(stream.req, 4), { name: "UploadError", status: 400 });
});

test("empty body remains an empty buffer", async () => {
  assert.deepEqual(await readBodyBuffer(new Request("http://localhost/upload", { method: "PUT" }), 4), Buffer.alloc(0));
});

test("propagates a stream read failure", async () => {
  const source = new ReadableStream({ pull(controller) { controller.error(new Error("connection lost")); } });
  const req = new Request("http://localhost/upload", { method: "PUT", body: source, duplex: "half" } as RequestInit);
  await assert.rejects(readBodyBuffer(req, 4), /connection lost/);
});
