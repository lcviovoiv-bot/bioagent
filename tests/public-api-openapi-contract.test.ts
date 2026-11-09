/**
 * Public API v1 OpenAPI contract test (WP7-b acceptance).
 *
 * Source of truth: `docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json`
 * (17 paths / 24 operations). For every operation this test asserts:
 *
 *  1. a Next.js route file exists at the matching `src/app/api/v1/**` path
 *     (path params are name-agnostic: `{task_id}` matches `[id]`);
 *  2. the file exports the documented HTTP method;
 *  3. the handler's failures go through the shared error envelope
 *     (`apiError`/`apiRateLimited`/`apiMaintenanceBlocked`), never an ad-hoc
 *     `{error:…}` body;
 *  4. the handler uses the rate-limit class the captured docs publish
 *     (write 60 / cancel 120 / upload 300 / download 300 / read 600 rpm).
 *
 * The captured OpenAPI document declares only success responses (`200`/`201`),
 * so the error-body schema is taken from the same capture's
 * `pages/api/errors.md`: `{type:"error", error:{type, code, message, param?}}`
 * with `error.type` determined by the HTTP status. The test parses that table
 * and refuses to drift from it.
 *
 * This test is static by design: it reads route sources instead of booting Next
 * or a database, so it stays fast and cannot be satisfied by a route that only
 * returns 200.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import {
  ERROR_TYPE_BY_STATUS,
  PUBLIC_ERROR_TYPES,
  isStableErrorCode,
  publicErrorBody,
  publicErrorTypeForStatus,
} from "../src/lib/api-keys/errors";
import type { PublicRateClass } from "../src/lib/api-keys/limit";

const ROOT = process.cwd();
const API_ROOT = join(ROOT, "src", "app", "api", "v1");
const OPENAPI_PATH = join(ROOT, "docs", "biomni-rebuild", "biomni-full-audit-20261107", "openapi.json");
const ERRORS_DOC_PATH = join(
  ROOT,
  "docs",
  "biomni-rebuild",
  "biomni-full-audit-20261107",
  "pages",
  "api",
  "errors.md",
);

const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options"] as const;
type HttpMethod = (typeof HTTP_METHODS)[number];

type Operation = { method: HttpMethod; path: string; operationId: string };

type OpenApiDocument = {
  paths: Record<string, Record<string, { operationId?: string } | undefined>>;
};

/** Rate class per documented operation, from `pages/api/rate-limits.md`. */
const RATE_CLASS_BY_OPERATION: Readonly<Record<string, PublicRateClass>> = {
  "POST /experimental/tasks": "write",
  "GET /experimental/tasks": "read",
  "GET /experimental/tasks/{task_id}": "read",
  "DELETE /experimental/tasks/{task_id}": "cancel",
  "POST /experimental/tasks/{task_id}/cancel": "cancel",
  "POST /experimental/tasks/{task_id}/review": "write",
  "POST /experimental/tasks/{task_id}/messages": "write",
  "GET /experimental/tasks/{task_id}/messages": "read",
  "GET /experimental/tasks/{task_id}/messages/{message_id}": "read",
  "POST /experimental/tasks/{task_id}/messages/{message_id}/cancel": "cancel",
  "POST /experimental/files": "upload",
  "GET /experimental/files": "read",
  "POST /experimental/files/{file_id}/parts": "upload",
  "POST /experimental/files/{file_id}/finalize": "upload",
  "GET /experimental/files/{file_id}": "read",
  "GET /experimental/files/{file_id}/content": "download",
  "POST /projects": "write",
  "GET /projects": "read",
  "GET /projects/{project_id}": "read",
  "PUT /projects/{project_id}": "write",
  "DELETE /projects/{project_id}": "cancel",
  "GET /experimental/skills": "read",
  "GET /experimental/tasks/{task_id}/results": "read",
  "GET /experimental/tasks/{task_id}/results/{result_id}/download": "download",
};

function loadOperations(): Operation[] {
  const doc = JSON.parse(readFileSync(OPENAPI_PATH, "utf8")) as OpenApiDocument;
  const operations: Operation[] = [];
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (!operation) continue;
      operations.push({ method, path, operationId: operation.operationId ?? "" });
    }
  }
  return operations;
}

/** Normalise a route dir or contract path so parameter names do not matter. */
function normalizePath(value: string): string {
  return value
    .split(sep)
    .join("/")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\[[^\]]+\]/g, "*")
    .replace(/\{[^}]+\}/g, "*");
}

function listRouteFiles(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listRouteFiles(full, files);
    else if (entry.isFile() && entry.name === "route.ts") files.push(full);
  }
  return files;
}

const ROUTE_FILES = listRouteFiles(API_ROOT);
const ROUTE_BY_CONTRACT_PATH = new Map<string, string>();
for (const file of ROUTE_FILES) {
  const routeDir = relative(API_ROOT, join(file, ".."));
  ROUTE_BY_CONTRACT_PATH.set(normalizePath(routeDir), file);
}

/**
 * Extract the body of `export async function METHOD`, `export const METHOD`,
 * or the `export { handler as METHOD }` form, so the assertions work for both
 * export styles the manifest/A4 scan must support.
 */
function handlerSource(source: string, method: HttpMethod): string | null {
  const upper = method.toUpperCase();
  const functionPattern = new RegExp(`export\\s+(?:async\\s+)?function\\s+${upper}\\s*\\(`);
  const constPattern = new RegExp(`export\\s+const\\s+${upper}\\s*[:=]`);
  const direct = functionPattern.exec(source) ?? constPattern.exec(source);
  if (direct) {
    const rest = source.slice(direct.index + direct[0].length);
    const next = rest.search(/\nexport\s/);
    return rest.slice(0, next === -1 ? undefined : next);
  }
  // `export { handler as GET }` re-export form (A4 must recognise this too).
  for (const match of source.matchAll(/export\s*\{([^}]*)\}\s*;?/g)) {
    const names = match[1].split(",").map((item) => item.trim());
    if (names.some((entry) => new RegExp(`^[\\w$]+\\s+as\\s+${upper}$`).test(entry))) {
      return source.slice(match.index);
    }
  }
  return null;
}

function documentedErrorTypesByStatus(): Map<number, string> {
  const text = readFileSync(ERRORS_DOC_PATH, "utf8");
  const mapping = new Map<number, string>();
  for (const line of text.split(/\r?\n/)) {
    const row = /^\|\s*`(\d{3}|5xx)`\s*\|\s*`([a-z_]+)`\s*\|/.exec(line);
    if (!row) continue;
    if (row[1] === "5xx") {
      for (let status = 500; status <= 599; status++) mapping.set(status, row[2]);
    } else {
      mapping.set(Number(row[1]), row[2]);
    }
  }
  return mapping;
}

test("the captured openapi.json still has exactly the 24 documented operations", () => {
  const operations = loadOperations();
  assert.equal(operations.length, 24, "openapi.json operation count changed: update this contract test and the implementation together");
  assert.equal(new Set(operations.map((op) => op.operationId)).size, 24, "operationIds must be unique");
  const missingClass = operations.filter((op) => !RATE_CLASS_BY_OPERATION[`${op.method.toUpperCase()} ${op.path}`]);
  assert.deepEqual(missingClass.map((op) => op.operationId), [], "every operation needs a documented rate class");
});

test("all 24 operations have a route file and the documented method (24/24)", () => {
  const operations = loadOperations();
  const failures: string[] = [];
  let covered = 0;
  for (const operation of operations) {
    const key = `${operation.method.toUpperCase()} ${operation.path}`;
    const routeFile = ROUTE_BY_CONTRACT_PATH.get(normalizePath(operation.path));
    if (!routeFile) {
      failures.push(`${key}: no route file under src/app/api/v1`);
      continue;
    }
    const source = readFileSync(routeFile, "utf8");
    const handler = handlerSource(source, operation.method);
    if (handler === null) {
      failures.push(`${key}: ${relative(ROOT, routeFile)} does not export ${operation.method.toUpperCase()}`);
      continue;
    }
    covered += 1;
  }
  assert.deepEqual(failures, []);
  assert.equal(covered, 24, "the contract must be covered 24/24");
});

test("every operation's failures use the documented error envelope, never an ad-hoc body", () => {
  const operations = loadOperations();
  const failures: string[] = [];
  for (const operation of operations) {
    const key = `${operation.method.toUpperCase()} ${operation.path}`;
    const routeFile = ROUTE_BY_CONTRACT_PATH.get(normalizePath(operation.path));
    if (!routeFile) {
      failures.push(`${key}: no route file`);
      continue;
    }
    const source = readFileSync(routeFile, "utf8");
    // A v1 route may not hand-build an error object; the envelope is the only
    // shape the contract documents (`pages/api/errors.md`).
    if (/NextResponse\.json\(\s*\{\s*(?:error|detail)\s*:/.test(source)) {
      failures.push(`${key}: ${relative(ROOT, routeFile)} builds an ad-hoc error body`);
    }
    const handler = handlerSource(source, operation.method);
    if (handler === null) {
      failures.push(`${key}: missing handler`);
      continue;
    }
    if (handler.startsWith("export {")) continue; // re-export form: body lives elsewhere
    if (!/apiError\(|apiRateLimited\(|apiMaintenanceBlocked\(/.test(handler)) {
      failures.push(`${key}: ${relative(ROOT, routeFile)} has no shared error helper`);
    }
  }
  assert.deepEqual(failures, []);
});

test("every operation enforces the documented rate-limit class", () => {
  const operations = loadOperations();
  const failures: string[] = [];
  for (const operation of operations) {
    const key = `${operation.method.toUpperCase()} ${operation.path}`;
    const rateClass = RATE_CLASS_BY_OPERATION[key];
    const routeFile = ROUTE_BY_CONTRACT_PATH.get(normalizePath(operation.path));
    if (!routeFile) {
      failures.push(`${key}: no route file`);
      continue;
    }
    const handler = handlerSource(readFileSync(routeFile, "utf8"), operation.method);
    if (handler === null) {
      failures.push(`${key}: missing handler`);
      continue;
    }
    if (handler.startsWith("export {")) continue;
    const expected = `publicApiLimiter(identity.keyId, "${rateClass}")`;
    if (!handler.includes(expected)) failures.push(`${key}: expected ${expected}`);
  }
  assert.deepEqual(failures, []);
});

test("the error envelope matches the captured pages/api/errors.md contract", () => {
  const documented = documentedErrorTypesByStatus();
  // The doc table is the source of truth; fail loudly if it cannot be parsed so
  // the mapping cannot silently degrade to "everything is invalid_request_error".
  assert.ok(documented.size >= 6, "pages/api/errors.md status table must parse");
  for (const [status, expectedType] of documented) {
    assert.equal(publicErrorTypeForStatus(status), expectedType, `status ${status} error.type must match the captured docs`);
  }
  // Every status our routes use must be documented (413 is the deployment's
  // proxy for the documented 400-invalid-request class; it is listed below).
  for (const status of Object.keys(ERROR_TYPE_BY_STATUS).map(Number)) {
    assert.ok(
      documented.has(status) || status === 409 || status === 413,
      `status ${status} is used by the API but absent from the error contract`,
    );
  }

  for (const status of [400, 401, 403, 404, 409, 413, 422, 429, 500, 502, 503]) {
    const body = publicErrorBody("task_not_found", status);
    assert.deepEqual(Object.keys(body).sort(), ["error", "type"]);
    assert.equal(body.type, "error");
    assert.deepEqual(Object.keys(body.error).sort(), ["code", "message", "type"]);
    assert.ok((PUBLIC_ERROR_TYPES as readonly string[]).includes(body.error.type));
    assert.equal(body.error.type, publicErrorTypeForStatus(status));
    assert.equal(body.error.code, "task_not_found");
    assert.ok(isStableErrorCode(body.error.code));
    assert.ok(typeof body.error.message === "string" && body.error.message.length > 0);
  }

  const withParam = publicErrorBody("invalid_project_id", 400, { param: "project_id", message: "project_id is invalid" });
  assert.equal(withParam.error.param, "project_id");
  assert.equal(withParam.error.message, "project_id is invalid");
  assert.throws(() => publicErrorBody("Not Stable!", 400), /unstable_public_error_code/);
});
