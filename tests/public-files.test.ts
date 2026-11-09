import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PUBLIC_FILES_LIMIT,
  MAX_PUBLIC_FILES_LIMIT,
  fileList,
  fileView,
  parseFilesLimit,
  safeSize,
} from "../src/lib/api-keys/files";

const AT = new Date("2026-11-09T12:00:00.000Z");

test("BigInt sizes are clamped to safe JSON numbers", () => {
  assert.equal(safeSize(12n), 12);
  assert.equal(safeSize(12), 12);
  assert.equal(safeSize(0n), 0);
  assert.equal(safeSize(-5), 0);
  assert.equal(safeSize(Number.NaN), 0);
  assert.equal(safeSize(10n ** 30n), Number.MAX_SAFE_INTEGER);
});

test("a dataset object becomes a contract file", () => {
  assert.deepEqual(fileView({ id: "obj1", name: "sample.fastq.gz", sizeBytes: 2048n, createdAt: AT, dataset: { projectId: "prj1" } }), {
    id: "obj1",
    type: "file",
    created_at: "2026-11-09T12:00:00.000Z",
    filename: "sample.fastq.gz",
    size_bytes: 2048,
    purpose: "input",
    mime_type: null,
    task_id: null,
    project_id: "prj1",
    platform: "api",
  });
  assert.equal(fileView({ id: "obj1", name: "x", sizeBytes: 1n, createdAt: AT, dataset: { projectId: null } }).project_id, null);
});

test("file lists report cursors and has_more", () => {
  const rows = [
    fileView({ id: "a", name: "a", sizeBytes: 1n, createdAt: AT, dataset: { projectId: "p" } }),
    fileView({ id: "b", name: "b", sizeBytes: 2n, createdAt: AT, dataset: { projectId: "p" } }),
  ];
  assert.deepEqual(fileList(rows, true), { type: "list", data: rows, has_more: true, first_id: "a", last_id: "b" });
  assert.deepEqual(fileList([], false), { type: "list", data: [], has_more: false, first_id: null, last_id: null });
});

test("limit parsing follows the contract bounds", () => {
  assert.equal(parseFilesLimit(null), DEFAULT_PUBLIC_FILES_LIMIT);
  assert.equal(parseFilesLimit("1"), 1);
  assert.equal(parseFilesLimit(String(MAX_PUBLIC_FILES_LIMIT)), MAX_PUBLIC_FILES_LIMIT);
  assert.equal(parseFilesLimit("0"), null);
  assert.equal(parseFilesLimit("101"), null);
  assert.equal(parseFilesLimit("abc"), null);
  assert.equal(parseFilesLimit("-5"), null);
});
