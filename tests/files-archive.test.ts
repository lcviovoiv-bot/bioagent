import assert from "node:assert/strict";
import test from "node:test";
import {
  ARCHIVE_MAX_FILES,
  FilesArchiveError,
  parseArchivePaths,
} from "../src/lib/files/archive";

function rejects(input: unknown) {
  assert.throws(() => parseArchivePaths(input), (error: unknown) => error instanceof FilesArchiveError);
}

test("normalizes separators, strips leading slashes, and de-duplicates", () => {
  assert.deepEqual(
    parseArchivePaths(["proj_a/job_1/out.csv", "proj_a\\job_1\\out.csv", "/proj_a/job_1/out.csv"]),
    ["proj_a/job_1/out.csv"],
  );
});

test("keeps folder structure and order for distinct paths", () => {
  assert.deepEqual(parseArchivePaths(["a/b.txt", "c.txt"]), ["a/b.txt", "c.txt"]);
});

test("rejects traversal, absolute drive paths, and control characters", () => {
  for (const bad of ["../etc/passwd", "a/../../b", ".", "a/./b", "C:/x", "a\u0000b", "a\nb", "", "   "]) {
    rejects([bad]);
  }
});

test("rejects a non-array, an empty list, and non-string members", () => {
  rejects(undefined);
  rejects([]);
  rejects(["ok.txt", 42]);
});

test("caps the number of files per archive", () => {
  const tooMany = Array.from({ length: ARCHIVE_MAX_FILES + 1 }, (_, index) => `f${index}.txt`);
  rejects(tooMany);
  assert.equal(parseArchivePaths(tooMany.slice(0, ARCHIVE_MAX_FILES)).length, ARCHIVE_MAX_FILES);
});
