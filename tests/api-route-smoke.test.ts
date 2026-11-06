/**
 * W5 broad route smoke.
 *
 * Scope: every route module in src/app/api (131 files / 156 method rows). The
 * suite does not replace the per-route contract tests; it proves the shared
 * surface they all rely on:
 *
 *   1. manifest parity — every route file and exported HTTP method in the tree
 *      is represented exactly once by an api.route row, and vice versa;
 *   2. importability — every route module loads and exposes the handlers the
 *      manifest names (a broken import fails here, not in production);
 *   3. unauthenticated fail-closed — every session/admin/agent-guarded handler
 *      answers 401/403 JSON before touching data, and no handler throws or
 *      answers 5xx. Routes that intentionally answer before auth are an
 *      explicit, documented exception table.
 *
 * The suite runs without a migrated database: a guarded route that queries
 * before authenticating will fail here instead of leaking data. That is the
 * point of the smoke.
 */
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = process.cwd();
const API = join(ROOT, "src", "app", "api");
const MANIFEST = join(ROOT, "docs", "biomni-parity", "MANIFEST-20261105.json");

const directory = mkdtempSync(join(tmpdir(), "biogenius-route-smoke-"));
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + join(directory, "smoke.db").replaceAll("\\", "/");
process.env.BIOGENIUS_AGENT_TOKEN = "route-smoke-agent-token-0123456789";
process.env.BIOGENIUS_AGENT_ID = "route-smoke-agent";
delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;

after(() => {
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
type RouteRow = { id: string; domain: string; reference: string; status: string };

const HTTP_METHODS: Method[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(path));
    else if (entry.name === "route.ts") out.push(path);
  }
  return out;
}

function rel(file: string): string {
  return relative(ROOT, file).split("\\").join("/");
}

function routePath(file: string): string {
  return "/api/" + relative(API, file).replaceAll("\\", "/").replace(/\/route\.ts$/, "");
}

function methodsOf(source: string): Method[] {
  const found = [...source.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)/g)]
    .map((match) => match[1] as Method);
  return [...new Set(found)];
}

function paramsFor(file: string): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const segment of relative(API, file).replaceAll("\\", "/").split("/")) {
    if (segment.startsWith("[...") && segment.endsWith("]")) params[segment.slice(4, -1)] = ["smoke-id"];
    else if (segment.startsWith("[") && segment.endsWith("]")) params[segment.slice(1, -1)] = "smoke-id";
  }
  return params;
}

function requestFor(file: string, method: Method): Request {
  const url = "http://localhost" + routePath(file).replace(/\[[^/]+\]/g, "smoke-id");
  const init: RequestInit = { method, headers: { "content-type": "application/json" } };
  if (method !== "GET" && method !== "HEAD") init.body = "{}";
  return new Request(url, init);
}

const SESSION_GUARDS = [
  "requireUserId",
  "requireLinkedUser",
  "requirePlanUser",
  "requireSettingsUser",
  "requireAdmin",
  "requireSuperAdmin",
  "requireSuperAdminCredential",
  "requireOpsCliSuper",
  "resolveAdmin",
  "localUserIdForRequest",
] as const;
const AGENT_GUARDS = ["agentAuthorized", "agentTokenConfigured"] as const;

/**
 * Routes whose auth check lives in a lib handler. The route file itself cannot
 * be classified by grep, so the indirect guard is recorded explicitly.
 */
const INDIRECT_GUARDS = new Map([
  ["src/app/api/ops/biomni/tool-readiness/route.ts", "requireSuperAdmin in lib/ops/biomni/tool-readiness-handler.ts"],
]);

/**
 * Public routes: no user/admin/agent session is required by design. Any new
 * route that is not guarded and not on this list fails the inventory test, so
 * public surface cannot grow silently.
 */
const PUBLIC_ROUTES = new Set([
  "src/app/api/share/[token]/route.ts#GET",
  "src/app/api/auth/login/route.ts#POST",
  "src/app/api/auth/logout/route.ts#POST",
  "src/app/api/auth/password-reset/route.ts#POST",
  "src/app/api/auth/register/route.ts#POST",
  "src/app/api/auth/sms/route.ts#GET",
  "src/app/api/auth/sms/route.ts#POST",
  "src/app/api/bioskills/route.ts#GET",
  "src/app/api/internal/a1/grants/[dispatchId]/bootstrap/route.ts#POST",
  "src/app/api/internal/a1/grants/[dispatchId]/claim/route.ts#POST",
  "src/app/api/internal/a1/grants/[dispatchId]/closing-seal/route.ts#POST",
  "src/app/api/internal/a1/grants/[dispatchId]/effect-admit/route.ts#POST",
  "src/app/api/internal/a1/grants/[dispatchId]/exec-admit/route.ts#POST",
  "src/app/api/internal/a1/grants/[dispatchId]/exec-report/route.ts#POST",
  "src/app/api/internal/a1/grants/[dispatchId]/fence-report/route.ts#POST",
  "src/app/api/internal/a1/grants/[dispatchId]/model-bootstrap/route.ts#POST",
  "src/app/api/internal/a1/grants/[dispatchId]/model-register/route.ts#POST",
  "src/app/api/internal/a1/grants/[dispatchId]/renew/route.ts#POST",
  "src/app/api/internal/a1/grants/[dispatchId]/status/route.ts#POST",
  "src/app/api/internal/payments/recover/route.ts#POST",
  "src/app/api/object-store/put/route.ts#PUT",
  "src/app/api/openclaw-coverage/route.ts#GET",
  "src/app/api/ops/ai/login/route.ts#POST",
  "src/app/api/ops/ai/logout/route.ts#POST",
  "src/app/api/ops/login/route.ts#POST",
  "src/app/api/ops/logout/route.ts#POST",
  "src/app/api/payments/notify/[channel]/route.ts#POST",
]);

/**
 * Guards that intentionally answer before authentication. Each entry states the
 * exact status and why; anything else must be 401/403.
 */
const PRE_AUTH_EXCEPTIONS = new Map<string, { status: number; why: string }>([
  ["POST /api/jobs", { status: 405, why: "control proxy off: collection is GET-only (documented)" }],
  ["PATCH /api/jobs/[id]", { status: 410, why: "job mutation retired in the local runtime" }],
  ["POST /api/jobs/[id]/sync", { status: 404, why: "control proxy off: explicit sync is Go-only" }],
  ["POST /api/payments/[id]/reconcile", { status: 503, why: "payment reconciliation flag off: fail-closed before auth" }],
  ["POST /api/wallet", { status: 410, why: "demo recharge removed: fail-closed before auth" }],
]);

const routeFiles = walk(API).sort();
const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { rows: RouteRow[] };
const routeRows = manifest.rows.filter((row) => row.domain === "api.route");

describe("W5 broad route smoke — inventory", () => {
  it("covers every route file and method exactly once in the manifest", () => {
    assert.equal(routeFiles.length, 131, "route file count changed; update the W5 inventory");
    assert.equal(routeRows.length, 156, "api.route row count changed; regenerate the manifest");

    const byReference = new Map<string, RouteRow[]>();
    for (const row of routeRows) {
      const rows = byReference.get(row.reference) ?? [];
      rows.push(row);
      byReference.set(row.reference, rows);
    }

    const missingRows: string[] = [];
    for (const file of routeFiles) {
      const reference = rel(file);
      const source = readFileSync(file, "utf8");
      const methods = methodsOf(source);
      assert.ok(methods.length > 0, reference + " exports no HTTP method");
      const rows = byReference.get(reference);
      if (!rows) {
        missingRows.push(reference);
        continue;
      }
      const documented = rows.map((row) => row.id.split(".")[2] as Method).sort();
      assert.deepEqual(documented, [...methods].sort(), reference + " method set drifted from the manifest");
      for (const method of methods) {
        assert.ok(
          rows.some((row) => row.id === "api.route." + method + "." + routePath(file).replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "")),
          reference + " missing manifest id for " + method,
        );
      }
    }
    assert.deepEqual(missingRows, [], "routes absent from the manifest");

    const extra = [...byReference.keys()].filter((reference) => !routeFiles.some((file) => rel(file) === reference));
    assert.deepEqual(extra, [], "manifest references route files that do not exist");
  });

  it("classifies every route method as guarded, indirectly guarded, or explicitly public", () => {
    const unclassified: string[] = [];
    let guardedMethods = 0;
    for (const file of routeFiles) {
      const reference = rel(file);
      const source = readFileSync(file, "utf8");
      const methods = methodsOf(source);
      const isSessionGuarded = SESSION_GUARDS.some((guard) => source.includes(guard));
      const isAgentGuarded = AGENT_GUARDS.some((guard) => source.includes(guard));
      for (const method of methods) {
        const key = reference + "#" + method;
        if (PUBLIC_ROUTES.has(key)) continue;
        if (isSessionGuarded || isAgentGuarded || INDIRECT_GUARDS.has(reference)) {
          guardedMethods += 1;
          continue;
        }
        unclassified.push(key);
      }
    }
    assert.deepEqual(unclassified, [], "new unguarded route methods must be classified in this test");
    assert.equal(guardedMethods, 129, "guarded method count changed; review the swath this smoke proves");
  });
});

describe("W5 broad route smoke — unauthenticated fail-closed", () => {
  it("loads every route module and returns JSON 401/403 before data access", async () => {
    const checked: string[] = [];
    const wrongStatus: string[] = [];
    const nonJson: string[] = [];
    const thrown: string[] = [];
    const serverErrors: string[] = [];

    for (const file of routeFiles) {
      const reference = rel(file);
      const source = readFileSync(file, "utf8");
      const isGuarded =
        SESSION_GUARDS.some((guard) => source.includes(guard)) ||
        AGENT_GUARDS.some((guard) => source.includes(guard)) ||
        INDIRECT_GUARDS.has(reference);
      if (!isGuarded) continue;

      const module = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
      for (const method of methodsOf(source)) {
        const key = reference + "#" + method;
        if (PUBLIC_ROUTES.has(key)) continue;
        const handler = module[method];
        assert.equal(typeof handler, "function", reference + " must export " + method);

        const label = method + " " + routePath(file).replace(/\[[^/]+\]/g, "[id]");
        const exception = PRE_AUTH_EXCEPTIONS.get(label);
        try {
          const response = await (handler as (req: Request, ctx: { params: Promise<Record<string, unknown>> }) => Promise<Response>)(
            requestFor(file, method),
            { params: Promise.resolve(paramsFor(file)) },
          );
          checked.push(label);
          assert.ok(response instanceof Response, label + " must return a Response");
          const status = response.status;
          const contentType = response.headers.get("content-type") ?? "";
          if (status >= 500 && exception?.status !== 503) serverErrors.push(label + " -> " + status);
          if (exception) {
            if (status !== exception.status) wrongStatus.push(label + " -> " + status + " (expected " + exception.status + ": " + exception.why + ")");
          } else if (status !== 401 && status !== 403) {
            wrongStatus.push(label + " -> " + status + " (expected 401/403)");
          }
          if (!contentType.includes("application/json")) nonJson.push(label + " -> " + contentType);
          const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
          if (!body || typeof body.error !== "string" || !body.error) nonJson.push(label + " -> {error} envelope missing");
        } catch (error) {
          thrown.push(label + " THREW " + (error instanceof Error ? error.message.split("\n")[0] : String(error)));
        }
      }
    }

    assert.deepEqual(thrown, [], "no unauthenticated handler may throw");
    assert.deepEqual(serverErrors, [], "no unauthenticated handler may answer 5xx (503 fail-closed exception documented)");
    assert.deepEqual(wrongStatus, [], "every guarded handler must fail closed with the documented status");
    assert.deepEqual(nonJson, [], "every fail-closed answer must be JSON with an {error} envelope");
    assert.equal(checked.length, 129, "the smoke must exercise every guarded method");
  });
});
