import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PUBLIC_PROJECTS_LIMIT,
  parseProjectsLimit,
  projectList,
  projectView,
  validateCreateProjectInput,
  validateUpdateProjectInput,
} from "../src/lib/api-keys/projects";

const AT = new Date("2026-11-09T12:00:00.000Z");

test("a project view maps name to title and reports no updated_at", () => {
  assert.deepEqual(projectView({ id: "p1", name: "BRCA1", description: "variant work", createdAt: AT }), {
    id: "p1",
    type: "project",
    title: "BRCA1",
    description: "variant work",
    created_at: "2026-11-09T12:00:00.000Z",
    updated_at: null,
  });
  assert.equal(projectView({ id: "p1", name: "x", createdAt: AT }).description, null);
});

test("project lists report cursors and has_more", () => {
  const rows = [
    projectView({ id: "a", name: "a", createdAt: AT }),
    projectView({ id: "b", name: "b", createdAt: AT }),
  ];
  assert.deepEqual(projectList(rows, false), { type: "list", data: rows, has_more: false, first_id: "a", last_id: "b" });
  assert.deepEqual(projectList([], true), { type: "list", data: [], has_more: true, first_id: null, last_id: null });
});

test("create input is validated", () => {
  assert.deepEqual(validateCreateProjectInput({ title: "  BRCA1  " }), {
    ok: true,
    value: { title: "BRCA1", description: "" },
  });
  assert.deepEqual(validateCreateProjectInput({ title: "" }), { ok: false, error: "invalid_title" });
  assert.deepEqual(validateCreateProjectInput({ title: "t".repeat(129) }), { ok: false, error: "invalid_title" });
  assert.deepEqual(validateCreateProjectInput({ title: "x", extra: 1 }), { ok: false, error: "unknown_field" });
  assert.deepEqual(validateCreateProjectInput({ title: "x", description: "d".repeat(1025) }), {
    ok: false,
    error: "invalid_description",
  });
});

test("update input needs at least one field and allows clearing the description", () => {
  assert.deepEqual(validateUpdateProjectInput({ title: "New" }), { ok: true, value: { title: "New" } });
  assert.deepEqual(validateUpdateProjectInput({ description: null }), { ok: true, value: { description: "" } });
  assert.deepEqual(validateUpdateProjectInput({}), { ok: false, error: "invalid_title" });
  assert.deepEqual(validateUpdateProjectInput({ title: "x", description: "y" }), {
    ok: true,
    value: { title: "x", description: "y" },
  });
  assert.deepEqual(validateUpdateProjectInput({ other: 1 }), { ok: false, error: "unknown_field" });
});

test("limit parsing follows the contract bounds", () => {
  assert.equal(parseProjectsLimit(null), 20);
  assert.equal(parseProjectsLimit("1"), 1);
  assert.equal(parseProjectsLimit(String(MAX_PUBLIC_PROJECTS_LIMIT)), MAX_PUBLIC_PROJECTS_LIMIT);
  assert.equal(parseProjectsLimit("0"), null);
  assert.equal(parseProjectsLimit("101"), null);
  assert.equal(parseProjectsLimit("x"), null);
});
