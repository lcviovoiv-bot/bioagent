/**
 * W5 broad route smoke.
 *
 * Scope: every route module in src/app/api (169 files / 211 method rows as of
 * 2026-11-20; discovered by walking the tree, not from a hand-kept list). The
 * suite does not replace the per-route contract tests; it proves the shared
 * surface they all rely on:
 *
 *   1. discovery — every route module exports at least one handler, and the
 *      public allowlist contains no dead entries;
 *   2. classification — every discovered method is either guarded or an
 *      explicit, documented public exception, so the public surface cannot
 *      grow silently;
 *   3. unauthenticated fail-closed — every session/admin/agent-guarded handler
 *      answers 401/403 JSON before touching data, and no handler throws or
 *      answers 5xx.
 *
 * Upstream Biomni has no route inventory: its boundary is one process-wide
 * access token, so the equivalent here is "every handler is guarded unless it
 * is on the public list". The 2026-11-05 manifest is kept as historical
 * evidence and is deliberately NOT a gate any more — a snapshot that must be
 * hand-edited for every new route drifts by construction.
 *
 * The suite runs without a migrated database: a guarded route that queries
 * before authenticating will fail here instead of leaking data. That is the
 * point of the smoke.
 */
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { removeTempDir } from "./support/temp-cleanup";

const ROOT = process.cwd();
const API = join(ROOT, "src", "app", "api");

const directory = mkdtempSync(join(tmpdir(), "biomni-route-smoke-"));
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + join(directory, "smoke.db").replaceAll("\\", "/");
process.env.BIOMNI_AGENT_TOKEN = "route-smoke-agent-token-0123456789";
process.env.BIOMNI_AGENT_ID = "route-smoke-agent";
delete process.env.BIOMNI_CONTROL_SERVICE_TOKEN;

after(async () => {
  // Loading the route modules instantiates the app's Prisma singleton against
  // this temp database, so the file is still open when the hook runs and Windows
  // refuses the unlink. Disconnect first, then let the shared cleanup tolerate
  // whatever the platform still holds: teardown is not what this suite asserts.
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect().catch(() => undefined);
  await removeTempDir(directory);
});

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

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
 * `/api/v1/**` 是对外 OpenAPI 面，凭证是 bearer API key（`authenticateApiKey`）。
 * 这与上游 Biomni 的 `PROTOCOLS_IO_ACCESS_TOKEN` 同构：一个 token 管住整个公开面。
 * 无 key 时必须 401，所以归入 guarded，而不是 public。
 */
const API_KEY_GUARDS = ["authenticateApiKey"] as const;

/**
 * 预签名上传面：`PUT /experimental/files/{id}/parts/{n}` 的凭证是 URL 里的
 * HMAC capability token（`verifyUploadPartToken`），等价于 S3 的预签名 PUT，
 * 不能带 bearer key。无 token 一样 401，所以同样归入 guarded。
 */
const CAPABILITY_GUARDS = ["verifyUploadPartToken"] as const;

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
  "src/app/api/share/[token]/files/[fileId]/route.ts#GET",
  // 逐文件分享的公开读面（对齐上游 /v2/shared/artifacts/*）：匿名可达，
  // 可见性由响应里的 state 表达，非授权者拿不到文件名与字节。
  "src/app/api/shared/artifacts/[shareId]/route.ts#GET",
  "src/app/api/shared/artifacts/[shareId]/files/[index]/route.ts#GET",
  "src/app/api/auth/login/route.ts#POST",
  "src/app/api/auth/logout/route.ts#POST",
  "src/app/api/auth/password-reset/route.ts#POST",
  "src/app/api/auth/register/route.ts#POST",
  "src/app/api/auth/sms/route.ts#GET",
  "src/app/api/auth/sms/route.ts#POST",
  "src/app/api/bioskills/route.ts#GET",
  // 官方技能目录是只读公开面：游客可以列出 official 技能并查看详情，
  // 响应里只有 `authenticated: false`，不含任何账号数据。写入（POST/PATCH/DELETE）
  // 仍然走 requireLinkedUser，不在本白名单里。
  "src/app/api/skills/route.ts#GET",
  "src/app/api/skills/[id]/route.ts#GET",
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
  // 无会话、无 API key 的公开面：健康探针、关于页、Google OAuth 入口与回调。
  // OAuth 回调的凭证是 URL 里的 state/code，由处理器自己校验，不是会话。
  "src/app/api/health/route.ts#GET",
  "src/app/api/about/route.ts#GET",
  "src/app/api/auth/google/start/route.ts#GET",
  "src/app/api/auth/google/callback/route.ts#GET",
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
  // 两条对外路由先解析路径参数再验凭证：占位符 `smoke-id` 不满足 id 形状，
  // 因此在鉴权之前就以 400 结束（响应体只有错误码，不含任何数据）。
  [
    "PUT /api/v1/experimental/files/[id]/parts/[id]",
    { status: 400, why: "part number parsed before the capability token; placeholder is not a number" },
  ],
  [
    "GET /api/v1/experimental/tasks/[id]/results/[id]/download",
    { status: 400, why: "task/result ids validated before the bearer key; placeholder fails the id pattern" },
  ],
]);

const routeFiles = walk(API).sort();

describe("W5 broad route smoke — discovery", () => {
  it("discovers every route module and keeps the public allowlist honest", () => {
    assert.ok(routeFiles.length > 0, "no route modules found under src/app/api");

    const live = new Set<string>();
    for (const file of routeFiles) {
      const reference = rel(file);
      const methods = methodsOf(readFileSync(file, "utf8"));
      assert.ok(methods.length > 0, reference + " exports no HTTP method");
      for (const method of methods) live.add(reference + "#" + method);
    }

    // 白名单只能是「现存路由的豁免」：路由删了条目还留着，豁免就会指向空气，
    // 下一条同名路由会白白继承它。
    const stale = [...PUBLIC_ROUTES].filter((key) => !live.has(key));
    assert.deepEqual(stale, [], "public allowlist names routes that no longer exist");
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
      const isApiKeyGuarded = API_KEY_GUARDS.some((guard) => source.includes(guard));
      const isCapabilityGuarded = CAPABILITY_GUARDS.some((guard) => source.includes(guard));
      for (const method of methods) {
        const key = reference + "#" + method;
        if (PUBLIC_ROUTES.has(key)) continue;
        if (isSessionGuarded || isAgentGuarded || isApiKeyGuarded || isCapabilityGuarded || INDIRECT_GUARDS.has(reference)) {
          guardedMethods += 1;
          continue;
        }
        unclassified.push(key);
      }
    }
    assert.deepEqual(unclassified, [], "new unguarded route methods must be classified in this test");
    // 不钉具体数字：上游没有路由清单，钉一次数字就多一次「加路由必红」的噪音。
    // 真正的闸门是上面 unclassified 为空 —— 暴露面只能靠显式 public 白名单扩张。
    assert.ok(guardedMethods > 0, "no guarded methods discovered; the guard grep is broken");
  });
});

describe("W5 broad route smoke — unauthenticated fail-closed", () => {
  it("loads every route module and returns JSON 401/403 before data access", async () => {
    const checked: string[] = [];
    const expected: string[] = [];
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
        API_KEY_GUARDS.some((guard) => source.includes(guard)) ||
        CAPABILITY_GUARDS.some((guard) => source.includes(guard)) ||
        INDIRECT_GUARDS.has(reference);
      if (!isGuarded) continue;

      const module = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
      for (const method of methodsOf(source)) {
        const key = reference + "#" + method;
        if (PUBLIC_ROUTES.has(key)) continue;
        const handler = module[method];
        assert.equal(typeof handler, "function", reference + " must export " + method);

        const label = method + " " + routePath(file).replace(/\[[^/]+\]/g, "[id]");
        expected.push(label);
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
          // 两种契约形状都要认：内部路由是 `{error: string}`，对外 OpenAPI 面是
          // `{type:"error", error:{type,code,message}}`（见 lib/api-keys/errors.ts）。
          const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
          const envelope =
            body && typeof body.error === "string" && body.error
              ? true
              : !!body && typeof body.error === "object" && body.error !== null;
          if (!envelope) nonJson.push(label + " -> {error} envelope missing");
        } catch (error) {
          thrown.push(label + " THREW " + (error instanceof Error ? error.message.split("\n")[0] : String(error)));
        }
      }
    }

    assert.deepEqual(thrown, [], "no unauthenticated handler may throw");
    assert.deepEqual(serverErrors, [], "no unauthenticated handler may answer 5xx (503 fail-closed exception documented)");
    assert.deepEqual(wrongStatus, [], "every guarded handler must fail closed with the documented status");
    assert.deepEqual(nonJson, [], "every fail-closed answer must be JSON with an {error} envelope");
    // 覆盖性是结构式的：应测集合由同一轮扫描生成，漏测只会表现为「集合不相等」，
    // 而不是某个数字变了要人去猜该改成几。
    assert.deepEqual(
      [...checked].sort(),
      [...expected].sort(),
      "the smoke must exercise every guarded method",
    );
  });
});
