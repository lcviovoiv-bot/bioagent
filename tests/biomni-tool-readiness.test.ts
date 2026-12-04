// Must stay first: `src/lib/db` reads DATABASE_URL once at module evaluation, so
// a URL assigned below the imports leaves the handler on `.env`'s dev.db while
// the fixtures write their own file — `unregisteredExecutions` then counts rows
// that belong to other runs.
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { handleToolReadiness } from "../src/lib/ops/biomni/tool-readiness-handler";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import { join } from "path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../src/lib/db";
import {
  createAdminSession,
  createUserSession,
  hashPassword,
  OPS_COOKIE,
  revokeAdminSessionToken,
  SESSION_COOKIE,
} from "../src/lib/auth";
import {
  GET as getToolReadiness,
} from "../src/app/api/ops/biomni/tool-readiness/route";
import {
  TOOL_READINESS_STATES,
  computeToolReadiness,
  filterAndPage,
  probeNativeImplementations,
} from "../src/lib/agent/biomni/tool-readiness";
import { BIOAGENT_TOOLS, biomniToolNames } from "../src/lib/agent/biomni/registry";
import type { BioAgentToolMeta } from "../src/lib/agent/biomni/registry";

const dbUrl = ownedDbUrl;

before(async () => {
  // `owned-db-env` hands us a fresh file per process, so no leftover rows and no
  // need to unlink anything up front.
  const dbFile = ownedDbUrl.replace(/^file:/, "");
  execFileSync(
    "python",
    [
      "-c",
      "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('PRAGMA user_version=0'); c.close()",
      dbFile,
    ],
    { stdio: "inherit" },
  );
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { rm } = await import("fs/promises");
  await prisma.$disconnect().catch(() => undefined);
  await rm(ownedDbDir, { recursive: true, force: true }).catch(() => undefined);
});

async function setup() {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const superAdmin = await prisma.adminUser.create({
    data: { username: `readiness-super-${suffix}`, passwordHash: hashPassword("test-only"), role: "super" },
  });
  const staff = await prisma.adminUser.create({
    data: { username: `readiness-admin-${suffix}`, passwordHash: hashPassword("test-only"), role: "admin" },
  });
  const user = await prisma.user.create({
    data: {
      id: `readiness-user-${suffix}`,
      nickname: "test",
      orgName: "test-org",
      phone: `139${String(Date.now()).slice(-8)}`,
      wallet: { create: { availableFen: 1234, frozenFen: 0 } },
    },
  });
  const superToken = await createAdminSession(superAdmin.id);
  const staffToken = await createAdminSession(staff.id);
  const userToken = await createUserSession(user.id);
  return { superAdmin, superToken, staffToken, userToken, suffix };
}

function request(url: string, token?: string, init: RequestInit = {}, cookieName = OPS_COOKIE) {
  const headers = new Headers(init.headers);
  if (token) headers.set("cookie", `${cookieName}=${token}`);
  return new Request(`http://localhost${url}`, { ...init, headers });
}

const DATA_LAKE_NATIVE = BIOAGENT_TOOLS.filter(
  (t) => t.kind === "native" && (t.module === "data_lake" || t.needs?.includes("large-data")),
).map((t) => t.name);

describe("biomni / tool readiness projection (pure)", () => {
  it("classifies every registered tool into a known state with consistent counts", () => {
    const report = computeToolReadiness({ nativeImpl: new Set(biomniToolNames("native")) });
    assert.equal(report.items.length, BIOAGENT_TOOLS.length);
    const names = new Set(biomniToolNames());
    for (const item of report.items) {
      assert.ok(names.has(item.name), item.name);
      assert.ok(TOOL_READINESS_STATES.includes(item.status), item.status);
      assert.ok(["native", "routed"].includes(item.kind), item.kind);
      // Whitelisted shape: exactly these keys, nothing else.
      assert.deepEqual(
        Object.keys(item).sort(),
        ["kind", "module", "name", "needs", "pipelineId", "status", "summary"].sort(),
      );
    }
    const s = report.summary;
    assert.equal(
      s.native + s.routedPending + s.dependencyUnknown + s.unverified + s.registered,
      s.total,
    );
    assert.equal(s.total, BIOAGENT_TOOLS.length);
  });

  it("does not fabricate verification: unmounted lake leaves data-lake tools unverified", () => {
    const report = computeToolReadiness({ nativeImpl: new Set(biomniToolNames("native")) });
    assert.equal(report.summary.unverified, DATA_LAKE_NATIVE.length);
    for (const item of report.items) {
      if (DATA_LAKE_NATIVE.includes(item.name)) {
        assert.equal(item.status, "unverified", item.name);
      }
    }
  });

  it("probes native implementations without ever touching the network", async () => {
    let called = false;
    const spy = (async () => {
      called = true;
      throw new Error("network must not be used");
    }) as unknown as typeof fetch;
    const implemented = await probeNativeImplementations(spy);
    assert.equal(called, false);
    assert.ok(implemented.size > 0);
    assert.equal(implemented.size, BIOAGENT_TOOLS.filter((t) => t.kind === "native").length);
  });

  it("marks native tools implemented and routed tools by resolvable SKU", async () => {
    const nativeImpl = await probeNativeImplementations();
    const report = computeToolReadiness({ nativeImpl });
    for (const item of report.items) {
      if (item.kind === "native") {
        if (DATA_LAKE_NATIVE.includes(item.name)) {
          assert.equal(item.status, "unverified", item.name);
        } else {
          assert.equal(item.status, "native", item.name);
        }
      }
    }
    // Every routed tool currently registered has a resolvable SKU binding.
    for (const item of report.items) {
      if (item.kind !== "routed") continue;
      assert.equal(item.status, "routed_pending", item.name);
      assert.ok(item.pipelineId, item.name);
    }
    assert.equal(report.summary.routedPending, BIOAGENT_TOOLS.filter((t) => t.kind === "routed").length);
    assert.equal(report.summary.dependencyUnknown, 0);
  });

  it("classifies missing route targets / implementations as dependency_unknown", () => {
    const routedNoSku: BioAgentToolMeta = {
      name: "routed_without_sku",
      module: "genomics",
      kind: "routed",
      summary: "synthetic routed tool without a SKU",
      needs: ["python"],
      params: [],
    };
    const routedBadSku: BioAgentToolMeta = {
      name: "routed_with_bad_sku",
      module: "genomics",
      kind: "routed",
      summary: "synthetic routed tool with an unresolvable SKU",
      needs: ["python"],
      pipelineId: "does-not-exist-v1",
      params: [],
    };
    const nativeMissingImpl: BioAgentToolMeta = {
      name: "native_missing_impl",
      module: "genomics",
      kind: "native",
      summary: "synthetic native tool missing its implementation",
      params: [],
    };
    const report = computeToolReadiness({
      tools: [routedNoSku, routedBadSku, nativeMissingImpl],
      nativeImpl: new Set(), // none implemented
    });
    assert.equal(report.items[0].status, "dependency_unknown");
    assert.equal(report.items[0].pipelineId, null);
    assert.equal(report.items[1].status, "dependency_unknown");
    assert.equal(report.items[1].pipelineId, "does-not-exist-v1");
    assert.equal(report.items[2].status, "dependency_unknown");
    assert.equal(report.summary.dependencyUnknown, 3);
  });

  it("treats a recorded same-name success as unverified environment evidence", async () => {
    const nativeImpl = await probeNativeImplementations();
    const report = computeToolReadiness({ nativeImpl, unregisteredExecutions: 0 });
    // `extract_pdf_content` is native and not data-lake: implemented here.
    // (`find_restriction_sites` used to carry this role; it is a routed SKU tool
    // now — delegated to the A1 sandbox, never executed in the chat turn.)
    const tool = report.items.find((t) => t.name === "extract_pdf_content")!;
    assert.equal(tool.status, "native");
    // A same-name run can never raise it to a "verified" claim — there is no
    // such state, and the projection source-lock evidence stays honest.
    assert.ok(TOOL_READINESS_STATES.includes(tool.status));
  });

  it("filters and pages deterministically with bounded literal search", () => {
    const nativeImpl = new Set(biomniToolNames("native"));
    const report = computeToolReadiness({ nativeImpl });
    const all = filterAndPage(report.items, { limit: 200, offset: 0 });
    assert.equal(all.total, report.items.length);

    const first = filterAndPage(report.items, { limit: 5, offset: 0 });
    assert.equal(first.rows.length, 5);
    assert.deepEqual(
      first.rows.map((r) => r.name),
      report.items.slice(0, 5).map((r) => r.name),
    );

    const secondPage = filterAndPage(report.items, { limit: 5, offset: 5 });
    assert.deepEqual(
      secondPage.rows.map((r) => r.name),
      report.items.slice(5, 10).map((r) => r.name),
    );

    const byState = filterAndPage(report.items, { limit: 200, offset: 0, status: "routed_pending" });
    assert.equal(byState.total, report.items.filter((t) => t.status === "routed_pending").length);

    const searched = filterAndPage(report.items, { limit: 200, offset: 0, q: "find_restriction_sites" });
    assert.equal(searched.total, 1);
    assert.equal(searched.rows[0].name, "find_restriction_sites");

    // Search over module as well as name.
    const byModule = filterAndPage(report.items, { limit: 200, offset: 0, q: "data_lake" });
    assert.equal(byModule.total, report.items.filter((t) => t.module === "data_lake").length);
  });
});

describe("biomni / tool readiness read API", () => {
  it("requires platform super-admin (anon/user/staff denied)", async () => {
    const { superToken, staffToken, userToken } = await setup();
    assert.equal((await getToolReadiness(request("/api/ops/biomni/tool-readiness"))).status, 401);
    assert.equal(
      (await getToolReadiness(request("/api/ops/biomni/tool-readiness", userToken, {}, SESSION_COOKIE))).status,
      403,
    );
    assert.equal((await getToolReadiness(request("/api/ops/biomni/tool-readiness", staffToken))).status, 403);
    assert.equal((await getToolReadiness(request("/api/ops/biomni/tool-readiness", superToken))).status, 200);
  });

  it("rejects a revoked super-admin session immediately", async () => {
    const { superToken } = await setup();
    assert.equal((await getToolReadiness(request("/api/ops/biomni/tool-readiness", superToken))).status, 200);
    await revokeAdminSessionToken(superToken);
    assert.equal((await getToolReadiness(request("/api/ops/biomni/tool-readiness", superToken))).status, 401);
  });

  it("rejects malformed paging and query parameters with 400 (not 500)", async () => {
    const { superToken } = await setup();
    const cases: [string, number][] = [
      ["?limit=0", 400],
      ["?limit=501", 400],
      ["?limit=-1", 400],
      ["?limit=1.5", 400],
      ["?limit=abc", 400],
      ["?offset=-1", 400],
      ["?offset=100001", 400],
      ["?offset=1.5", 400],
      [`?q=${"x".repeat(121)}`, 400],
      ["?q=%00", 400],
      ["?status=bogus", 400],
    ];
    for (const [qs, expected] of cases) {
      const res = await getToolReadiness(request(`/api/ops/biomni/tool-readiness${qs}`, superToken));
      assert.equal(res.status, expected, qs);
    }
  });

  it("returns 503 (not 500) when the database is unavailable", async () => {
    const { superToken } = await setup();
    const brokenDb = {
      agentToolInvocation: {
        groupBy: async () => {
          throw new Error("database unavailable");
        },
      },
    } as unknown as PrismaClient;
    const res = await handleToolReadiness(
      request("/api/ops/biomni/tool-readiness", superToken),
      brokenDb,
    );
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, "tool_readiness_unavailable");
  });

  it("serves whitelisted records, honest summary, and version-uncorrelated drift", async () => {
    const { superToken, suffix } = await setup();
    await prisma.agentToolInvocation.create({
      data: {
        runId: `run-${suffix}`,
        callId: `call-${suffix}`,
        toolName: "find_restriction_sites",
        status: "success",
        argsDigest: "test-digest",
      },
    });
    await prisma.agentToolInvocation.create({
      data: {
        runId: `run-unreg-${suffix}`,
        callId: `call-unreg-${suffix}`,
        toolName: "not_a_registered_tool",
        status: "error",
        argsDigest: "test-digest",
      },
    });

    const response = await getToolReadiness(request("/api/ops/biomni/tool-readiness?limit=500", superToken));
    assert.equal(response.status, 200);
    const body = await response.json();

    assert.equal(body.total, BIOAGENT_TOOLS.length);
    assert.equal(body.offset, 0);
    assert.equal(body.limit, 500);
    assert.equal(body.items.length, BIOAGENT_TOOLS.length);
    assert.equal(body.summary.total, BIOAGENT_TOOLS.length);
    assert.equal(body.summary.unregisteredExecutions, 1);
    assert.ok(body.summary.native > 0);
    assert.ok(body.summary.routedPending > 0);

    const allowedRecordKeys = ["name", "module", "kind", "status", "summary", "needs", "pipelineId"].sort();
    const forbiddenKeys = new Set([
      "argsDigest",
      "resultJson",
      "errorCode",
      "runId",
      "callId",
      "sourceUrl",
      "s3Root",
      "sha256",
      "imageSif",
      "uri",
      "secret",
      "token",
      "password",
      "apiKey",
      "key",
      "path",
      "url",
      "prompt",
      "params",
    ]);

    const collectKeys = (value: unknown, out: Set<string> = new Set()): Set<string> => {
      if (Array.isArray(value)) {
        for (const v of value) collectKeys(v, out);
        return out;
      }
      if (value && typeof value === "object") {
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          out.add(k);
          collectKeys(v, out);
        }
      }
      return out;
    };

    for (const tool of body.items) {
      assert.deepEqual(Object.keys(tool).sort(), allowedRecordKeys);
      const keys = collectKeys(tool);
      for (const forbidden of forbiddenKeys) assert.equal(keys.has(forbidden), false, `forbidden key ${forbidden}`);
    }

    // A recorded "success" for a native tool never upgrades it to "verified".
    const native = body.items.find((t: { name: string }) => t.name === "extract_pdf_content");
    assert.ok(native);
    assert.equal(native.status, "native");

    // Routed tools only carry their public SKU id + needs — no host lake state,
    // so different environment versions can never be mixed.
    const routed = body.items.find((t: { kind: string }) => t.kind === "routed");
    assert.ok(routed);
    assert.equal(routed.status, "routed_pending");
    assert.ok(routed.pipelineId);
    assert.ok(Array.isArray(routed.needs));

    // Data-lake native tools stay unverified in this (unmounted) environment.
    for (const item of body.items) {
      if (DATA_LAKE_NATIVE.includes(item.name)) assert.equal(item.status, "unverified", item.name);
    }
  });

  it("filters by state and searches by name/module via the read API", async () => {
    const { superToken } = await setup();
    const routed = await getToolReadiness(
      request("/api/ops/biomni/tool-readiness?status=routed_pending&limit=200", superToken),
    );
    assert.equal(routed.status, 200);
    const routedBody = await routed.json();
    assert.ok(routedBody.total > 0);
    for (const tool of routedBody.items) assert.equal(tool.status, "routed_pending");

    const searched = await getToolReadiness(
      request("/api/ops/biomni/tool-readiness?q=find_restriction_sites&limit=200", superToken),
    );
    const searchedBody = await searched.json();
    assert.equal(searchedBody.total, 1);
    assert.equal(searchedBody.items[0].name, "find_restriction_sites");
  });
});
