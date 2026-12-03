// Must stay first: `src/lib/db` reads DATABASE_URL once at module evaluation, and
// a repo-relative `prisma/settings-test.db` cannot be reset reliably — the delete
// below races the previous run's engine, fails silently, and the suite then
// collides on the fixed u-settings-* ids.
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { rm } from "fs/promises";
import { PrismaClient } from "@prisma/client";

const dbUrl = ownedDbUrl;
process.env.DATABASE_URL = dbUrl;
const TEST_SECRET = "settings-test-secret-0123456789abcdef";
process.env.BIOMNI_SETTINGS_SECRET = TEST_SECRET;

const UA = "u-settings-a";
const UB = "u-settings-b";
let sessionA = "";
let sessionB = "";

type Json = Record<string, unknown>;

function request(
  url: string,
  init: { method?: string; body?: unknown; session?: string; userId?: string; origin?: string } = {},
): Request {
  const headers: Record<string, string> = { "x-user-id": init.userId ?? UA };
  if (init.session !== undefined) headers["x-auth-token"] = init.session;
  else headers["x-auth-token"] = sessionA;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.origin) headers.origin = init.origin;
  return new Request(url, {
    method: init.method ?? "GET",
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

async function profileGet(session = sessionA, userId = UA) {
  const { GET } = await import("../src/app/api/settings/profile/route");
  return GET(request("http://localhost/api/settings/profile", { session, userId }));
}

async function profilePut(body: unknown, session = sessionA, userId = UA, origin?: string) {
  const { PUT } = await import("../src/app/api/settings/profile/route");
  return PUT(request("http://localhost/api/settings/profile", { method: "PUT", body, session, userId, origin }));
}

async function privacyGet(session = sessionA, userId = UA) {
  const { GET } = await import("../src/app/api/settings/privacy/route");
  return GET(request("http://localhost/api/settings/privacy", { session, userId }));
}

async function privacyPut(body: unknown, session = sessionA, userId = UA, origin?: string) {
  const { PUT } = await import("../src/app/api/settings/privacy/route");
  return PUT(request("http://localhost/api/settings/privacy", { method: "PUT", body, session, userId, origin }));
}

async function connectorsGet(session = sessionA, userId = UA) {
  const { GET } = await import("../src/app/api/settings/connectors/route");
  return GET(request("http://localhost/api/settings/connectors", { session, userId }));
}

async function connectorsPost(body: unknown, session = sessionA, userId = UA) {
  const { POST } = await import("../src/app/api/settings/connectors/route");
  return POST(request("http://localhost/api/settings/connectors", { method: "POST", body, session, userId }));
}

async function connectorPatch(key: string, body: unknown, session = sessionA, userId = UA) {
  const { PATCH } = await import("../src/app/api/settings/connectors/[key]/route");
  return PATCH(request(`http://localhost/api/settings/connectors/${encodeURIComponent(key)}`, { method: "PATCH", body, session, userId }), {
    params: Promise.resolve({ key }),
  });
}

async function connectorDelete(key: string, session = sessionA, userId = UA) {
  const { DELETE } = await import("../src/app/api/settings/connectors/[key]/route");
  return DELETE(request(`http://localhost/api/settings/connectors/${encodeURIComponent(key)}`, { method: "DELETE", session, userId }), {
    params: Promise.resolve({ key }),
  });
}

async function integrationsGet(session = sessionA, userId = UA) {
  const { GET } = await import("../src/app/api/settings/integrations/route");
  return GET(request("http://localhost/api/settings/integrations", { session, userId }));
}

async function integrationPut(body: unknown, session = sessionA, userId = UA) {
  const { PUT } = await import("../src/app/api/settings/integrations/route");
  return PUT(request("http://localhost/api/settings/integrations", { method: "PUT", body, session, userId }));
}

async function integrationDelete(key: string, session = sessionA, userId = UA) {
  const { DELETE } = await import("../src/app/api/settings/integrations/[key]/route");
  return DELETE(request(`http://localhost/api/settings/integrations/${encodeURIComponent(key)}`, { method: "DELETE", session, userId }), {
    params: Promise.resolve({ key }),
  });
}

async function integrationTest(key: string, session = sessionA, userId = UA) {
  const { POST } = await import("../src/app/api/settings/integrations/[key]/test/route");
  return POST(request(`http://localhost/api/settings/integrations/${encodeURIComponent(key)}/test`, { method: "POST", session, userId }), {
    params: Promise.resolve({ key }),
  });
}

before(async () => {
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });

  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: UA,
      nickname: "Alice Zhang",
      orgName: "Lab A",
      department: "PI",
      phone: "13900001001",
      wallet: { create: { availableFen: 0, frozenFen: 0 } },
    },
  });
  await prisma.user.create({
    data: {
      id: UB,
      nickname: "Bob Li",
      orgName: "Lab B",
      department: "Student",
      phone: "13900001002",
      wallet: { create: { availableFen: 0, frozenFen: 0 } },
    },
  });
  await prisma.$disconnect();

  const auth = await import("../src/lib/auth");
  sessionA = await auth.createUserSession(UA);
  sessionB = await auth.createUserSession(UB);
});

after(async () => {
  await rm(ownedDbDir, { recursive: true, force: true }).catch(() => undefined);
});

describe("settings auth boundary", () => {
  it("refuses anonymous reads", async () => {
    const { GET } = await import("../src/app/api/settings/profile/route");
    const response = await GET(new Request("http://localhost/api/settings/profile"));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  });

  it("rejects cross-origin writes", async () => {
    const response = await privacyPut({ improveExperience: false }, sessionA, UA, "https://evil.example");
    assert.equal(response.status, 403);
    assert.equal(((await response.json()) as Json).error, "cross_origin_forbidden");
  });

  it("rejects a non-JSON body", async () => {
    const { PUT } = await import("../src/app/api/settings/privacy/route");
    const response = await PUT(
      new Request("http://localhost/api/settings/privacy", {
        method: "PUT",
        headers: { "x-user-id": UA, "x-auth-token": sessionA, "Content-Type": "text/plain" },
        body: "improveExperience=false",
      }),
    );
    assert.equal(response.status, 415);
  });
});

describe("settings profile", () => {
  it("reads defaults from the user row", async () => {
    const response = await profileGet();
    assert.equal(response.status, 200);
    const body = (await response.json()) as Json;
    assert.equal(body.firstName, "Alice Zhang");
    assert.equal(body.organization, "Lab A");
    assert.equal(body.jobTitle, "PI");
    assert.deepEqual(body.researchAreas, ["Genomics"]);
  });

  it("keeps the stored research areas canonical and rejects the Chinese label", async () => {
    const rejected = await profilePut({ researchAreas: ["基因组学"] });
    assert.equal(rejected.status, 400);
    assert.equal(((await rejected.json()) as Json).error, "invalid_profile");

    const response = await profilePut({
      firstName: "Alice",
      lastName: "Zhang",
      organization: "Lab A",
      jobTitle: "PI",
      scholarUrl: "https://scholar.google.com/citations?user=abc",
      websiteUrl: "https://lab.example.com",
      orcid: "0000-0002-1825-0097",
      researchAreas: ["Genomics", "Single Cell", "CRISPR / Gene Editing"],
      email: "Alice@Example.com",
    });
    assert.equal(response.status, 200);
    const body = (await response.json()) as Json;
    assert.equal(body.firstName, "Alice");
    assert.equal(body.lastName, "Zhang");
    assert.equal(body.email, "alice@example.com");
    assert.deepEqual(body.researchAreas, ["Genomics", "Single Cell", "CRISPR / Gene Editing"]);

    const readBack = (await (await profileGet()).json()) as Json;
    assert.equal(readBack.firstName, "Alice");
    assert.equal(readBack.email, "alice@example.com");
    assert.deepEqual(readBack.researchAreas, ["Genomics", "Single Cell", "CRISPR / Gene Editing"]);
  });

  it("validates ORCID and URL fields", async () => {
    const badOrcid = await profilePut({ orcid: "0000-0002" });
    assert.equal(badOrcid.status, 400);
    const badUrl = await profilePut({ websiteUrl: "javascript:alert(1)" });
    assert.equal(badUrl.status, 400);
    const badEmail = await profilePut({ email: "not-an-email" });
    assert.equal(badEmail.status, 400);
    const unknownField = await profilePut({ phone: "13900001009" });
    assert.equal(unknownField.status, 400);
  });

  it("keeps one user's profile out of another user's response", async () => {
    const body = (await (await profileGet(sessionB, UB)).json()) as Json;
    assert.equal(body.firstName, "Bob Li");
    assert.equal(body.organization, "Lab B");
    assert.deepEqual(body.researchAreas, ["Genomics"]);
  });
});

describe("settings privacy", () => {
  it("defaults to opted in and persists a toggle", async () => {
    const initial = (await (await privacyGet()).json()) as Json;
    assert.equal(initial.improveExperience, true);

    const saved = await privacyPut({ improveExperience: false });
    assert.equal(saved.status, 200);
    assert.equal(((await saved.json()) as Json).improveExperience, false);
    assert.equal(((await (await privacyGet()).json()) as Json).improveExperience, false);

    const rejected = await privacyPut({ improveExperience: true, extra: 1 });
    assert.equal(rejected.status, 400);
    assert.equal(((await rejected.json()) as Json).error, "invalid_privacy");
  });

  it("scopes the preference per user", async () => {
    assert.equal(((await (await privacyGet(sessionB, UB)).json()) as Json).improveExperience, true);
  });
});

describe("settings connectors", () => {
  it("returns the built-in catalog with an empty custom list", async () => {
    const body = (await (await connectorsGet()).json()) as {
      cloudStores: Json[];
      mcpServers: Json[];
      customConnectors: Json[];
    };
    assert.equal(body.cloudStores.length, 3);
    assert.equal(body.mcpServers.length, 2);
    assert.equal(body.customConnectors.length, 0);
    assert.equal(body.cloudStores[0].connected, false);
  });

  it("persists built-in connector state", async () => {
    const connected = await connectorPatch("google-drive", { connected: true });
    assert.equal(connected.status, 200);
    const connectedBody = (await connected.json()) as Json;
    assert.equal(connectedBody.connected, true);
    assert.equal(connectedBody.enabled, true);

    const enabled = await connectorPatch("github", { enabled: true });
    assert.equal(((await enabled.json()) as Json).enabled, true);
    const account = await connectorPatch("github", { connected: true, accountLabel: "octocat" });
    assert.equal(((await account.json()) as Json).accountLabel, "octocat");
    const disabled = await connectorPatch("github", { enabled: false });
    const disabledBody = (await disabled.json()) as Json;
    assert.equal(disabledBody.enabled, false);
    assert.equal(disabledBody.connected, false);

    const view = (await (await connectorsGet()).json()) as { cloudStores: Json[] };
    assert.equal(view.cloudStores.find((store) => store.key === "google-drive")?.connected, true);
  });

  it("rejects unknown keys and bad state payloads", async () => {
    assert.equal((await connectorPatch("nope", { enabled: true })).status, 404);
    const bad = await connectorPatch("google-drive", { accountLabel: 42 });
    assert.equal(bad.status, 400);
    assert.equal(((await bad.json()) as Json).error, "invalid_connector_state");
    assert.equal((await connectorPatch("google-drive", {})).status, 400);
  });

  it("creates, updates and deletes a custom connector", async () => {
    const created = await connectorsPost({
      name: "Lab MCP",
      serverUrl: "http://localhost:3000/mcp",
      authMode: "token",
      description: "internal tools",
    });
    assert.equal(created.status, 201);
    const connector = (await created.json()) as { key: string; authMode: string; custom: boolean };
    assert.match(connector.key, /^custom:[a-z0-9]+$/i);
    assert.equal(connector.authMode, "token");
    assert.equal(connector.custom, true);

    const duplicate = await connectorsPost({
      name: "Lab MCP",
      serverUrl: "https://example.com/mcp",
      authMode: "oauth",
    });
    assert.equal(duplicate.status, 409);
    assert.equal(((await duplicate.json()) as Json).error, "connector_exists");

    const insecure = await connectorsPost({ name: "Remote", serverUrl: "http://example.com/mcp", authMode: "oauth" });
    assert.equal(insecure.status, 400);
    const ftp = await connectorsPost({ name: "Ftp", serverUrl: "ftp://example.com/mcp", authMode: "oauth" });
    assert.equal(ftp.status, 400);

    const enabled = await connectorPatch(connector.key, { enabled: true });
    assert.equal(((await enabled.json()) as Json).enabled, true);
    const view = (await (await connectorsGet()).json()) as { customConnectors: Json[] };
    assert.equal(view.customConnectors.length, 1);
    assert.equal(view.customConnectors[0].enabled, true);

    const otherUser = (await (await connectorsGet(sessionB, UB)).json()) as { customConnectors: Json[] };
    assert.equal(otherUser.customConnectors.length, 0);

    const removed = await connectorDelete(connector.key);
    assert.equal(removed.status, 200);
    assert.equal(((await removed.json()) as Json).deleted, true);
    const after = (await (await connectorsGet()).json()) as { customConnectors: Json[] };
    assert.equal(after.customConnectors.length, 0);
  });

  it("refuses to delete a built-in connector", async () => {
    const response = await connectorDelete("google-drive");
    assert.equal(response.status, 400);
    assert.equal(((await response.json()) as Json).error, "builtin_connector");
  });
});

describe("settings integrations", () => {
  const nvidiaKey = "nvapi-abcdefghijklmnop";

  it("lists the reference catalog without any saved key material", async () => {
    const response = await integrationsGet();
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.ok(!text.includes("sealedKey"));
    const body = JSON.parse(text) as { integrations: Array<Json> };
    assert.equal(body.integrations.length, 7);
    assert.ok(body.integrations.every((entry) => entry.status === "unconfigured"));
    assert.ok(body.integrations.every((entry) => entry.configured === false));
  });

  it("rejects malformed save payloads", async () => {
    assert.equal((await integrationPut({ key: "nope", apiKey: nvidiaKey })).status, 404);
    assert.equal((await integrationPut({ key: "nvidia-nim", apiKey: "short" })).status, 400);
    assert.equal((await integrationPut({ key: "nvidia-nim", apiKey: nvidiaKey, extra: 1 })).status, 400);
    assert.equal((await integrationPut({ apiKey: nvidiaKey })).status, 400);
  });

  it("seals a saved key and never returns it", async () => {
    const response = await integrationPut({ key: "nvidia-nim", apiKey: nvidiaKey });
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.ok(!text.includes(nvidiaKey));
    const body = JSON.parse(text) as Json;
    assert.equal(body.configured, true);
    assert.equal(body.keyHint, "mnop");
    assert.equal(body.status, "saved");

    const prisma = new PrismaClient();
    const row = await prisma.integrationCredential.findUnique({
      where: { userId_integrationKey: { userId: UA, integrationKey: "nvidia-nim" } },
    });
    await prisma.$disconnect();
    assert.ok(row);
    assert.notEqual(row.sealedKey, nvidiaKey);
    assert.ok(!row.sealedKey.includes(nvidiaKey));

    const list = await integrationsGet();
    const listText = await list.text();
    assert.ok(!listText.includes(nvidiaKey));
  });

  it("runs a live probe and records the outcome", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }) as typeof fetch;
    try {
      const response = await integrationTest("nvidia-nim");
      assert.equal(response.status, 200);
      const body = (await response.json()) as Json;
      assert.equal(body.ok, true);
      assert.equal(body.mode, "live");
      assert.equal(body.status, "verified");
      assert.equal(calls, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }

    const list = (await (await integrationsGet()).json()) as { integrations: Array<Json> };
    const entry = list.integrations.find((row) => row.key === "nvidia-nim");
    assert.equal(entry?.status, "verified");
    assert.ok(entry?.testedAt);
  });

  it("marks a rejected live probe as failed", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response("denied", { status: 401 })) as typeof fetch;
    try {
      const response = await integrationTest("nvidia-nim");
      assert.equal(response.status, 200);
      const body = (await response.json()) as Json;
      assert.equal(body.ok, false);
      assert.equal(body.status, "failed");
      assert.match(String(body.message), /401/);
    } finally {
      globalThis.fetch = originalFetch;
    }
    const list = (await (await integrationsGet()).json()) as { integrations: Array<Json> };
    assert.equal(list.integrations.find((row) => row.key === "nvidia-nim")?.status, "failed");
  });

  it("uses a deterministic format check for providers without a probe", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response("unexpected", { status: 500 });
    }) as typeof fetch;
    try {
      assert.equal((await integrationPut({ key: "boltz", apiKey: "boltz-key-123456" })).status, 200);
      const response = await integrationTest("boltz");
      assert.equal(response.status, 200);
      const body = (await response.json()) as Json;
      assert.equal(body.ok, true);
      assert.equal(body.mode, "format");
      assert.equal(calls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("requires a saved credential before testing", async () => {
    const response = await integrationTest("adaptyv");
    assert.equal(response.status, 404);
    assert.equal(((await response.json()) as Json).error, "integration_not_configured");
    assert.equal((await integrationTest("nope")).status, 404);
  });

  it("fails closed when the sealing secret is missing", async () => {
    const saved = process.env.BIOMNI_SETTINGS_SECRET;
    delete process.env.BIOMNI_SETTINGS_SECRET;
    try {
      const response = await integrationPut({ key: "synapse", apiKey: "synapse-key-123456" });
      assert.equal(response.status, 503);
      assert.equal(((await response.json()) as Json).error, "settings_secret_unavailable");
    } finally {
      process.env.BIOMNI_SETTINGS_SECRET = saved;
    }
  });

  it("clears a saved key and reports a missing one", async () => {
    const removed = await integrationDelete("nvidia-nim");
    assert.equal(removed.status, 200);
    assert.equal(((await removed.json()) as Json).deleted, true);
    assert.equal((await integrationDelete("nvidia-nim")).status, 404);
    const list = (await (await integrationsGet()).json()) as { integrations: Array<Json> };
    assert.equal(list.integrations.find((row) => row.key === "nvidia-nim")?.status, "unconfigured");
  });
});

describe("research area translation", () => {
  it("maps every canonical key to a unique captured English label", async () => {
    const { RESEARCH_AREAS, RESEARCH_AREA_LABELS, DEFAULT_RESEARCH_AREA, researchAreaLabel, researchAreaValue, isResearchArea } =
      await import("../src/lib/settings/research-areas");
    assert.equal(RESEARCH_AREAS.length, 14);
    const labels = RESEARCH_AREAS.map((area) => RESEARCH_AREA_LABELS[area]);
    assert.equal(new Set(labels).size, labels.length);
    assert.ok(labels.every((label) => label.trim().length > 0));
    assert.equal(researchAreaLabel(DEFAULT_RESEARCH_AREA), "Genomics");
    assert.equal(researchAreaValue("单细胞"), "Single Cell");
    assert.equal(researchAreaValue("Genomics"), "Genomics");
    assert.equal(researchAreaValue("not a research area"), null);
    assert.equal(researchAreaLabel("not a research area"), "not a research area");
    assert.equal(isResearchArea("基因组学"), false);
    assert.equal(isResearchArea("Genomics"), true);
  });

  it("keeps the reference order from the captured settings page", async () => {
    const { RESEARCH_AREAS } = await import("../src/lib/settings/research-areas");
    assert.deepEqual([...RESEARCH_AREAS], [
      "Genomics",
      "Transcriptomics",
      "Proteomics",
      "Structural Biology",
      "Drug Discovery",
      "CRISPR / Gene Editing",
      "Human Genetics",
      "Immunology",
      "Neuroscience",
      "Metabolomics",
      "Single Cell",
      "Clinical Research",
      "Bioinformatics",
      "Other",
    ]);
  });
});
