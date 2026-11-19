import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { GET } from "../src/app/api/health/route";

/** Every env key the build anchor reads; nothing else is part of the contract. */
const BUILD_ENV = ["BIOMNI_BUILD_COMMIT", "GIT_COMMIT", "BIOMNI_BUILD_ID", "BIOMNI_DEPLOYED_AT"] as const;
type BuildKey = (typeof BUILD_ENV)[number];

type HealthBody = {
  status: string;
  maintenance: unknown;
  capabilities: unknown;
  enterprise: unknown;
  euAiAct: unknown;
  build: { commit: string | null; buildId: string | null; deployedAt: string | null };
};

/**
 * Call GET once with exactly the given build env, then restore the process env.
 * The anchor is read per request, so each call must start from a known environment.
 */
async function health(env: Partial<Record<BuildKey, string>>) {
  const saved = BUILD_ENV.map((key) => [key, process.env[key]] as const);
  try {
    for (const key of BUILD_ENV) delete process.env[key];
    for (const [key, value] of Object.entries(env)) process.env[key] = value;
    const res = await GET();
    return {
      status: res.status,
      cacheControl: res.headers.get("cache-control"),
      body: (await res.json()) as HealthBody,
    };
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe("GET /api/health build anchor", () => {
  it("reports nulls without disturbing the existing payload", async () => {
    const { status, cacheControl, body } = await health({});
    assert.equal(status, 200);
    assert.equal(cacheControl, "no-store");
    // Existing surfaces stay exactly as they were; only `build` is new.
    assert.deepEqual(Object.keys(body).sort(), ["build", "capabilities", "enterprise", "euAiAct", "maintenance", "status"]);
    assert.equal(body.status, "ok");
    assert.deepEqual(body.build, { commit: null, buildId: null, deployedAt: null });
  });

  it("prefers the deploy commit over the generic fallback", async () => {
    const { body } = await health({
      BIOMNI_BUILD_COMMIT: "e73997975853a735d54e77d71606caea9891bdb3",
      GIT_COMMIT: "84a558accd48b96e07080418030a2dc0630c65de",
      BIOMNI_BUILD_ID: "build-7",
      BIOMNI_DEPLOYED_AT: "2026-11-19T00:00:00Z",
    });
    assert.deepEqual(body.build, {
      commit: "e73997975853a735d54e77d71606caea9891bdb3",
      buildId: "build-7",
      deployedAt: "2026-11-19T00:00:00Z",
    });
  });

  it("falls back to GIT_COMMIT when the deploy commit is absent", async () => {
    const { body } = await health({ GIT_COMMIT: "84a558accd48b96e07080418030a2dc0630c65de" });
    assert.equal(body.build.commit, "84a558accd48b96e07080418030a2dc0630c65de");
    assert.equal(body.build.buildId, null);
  });

  it("treats blank values as missing instead of empty strings", async () => {
    const { body } = await health({
      BIOMNI_BUILD_COMMIT: "   ",
      GIT_COMMIT: "",
      BIOMNI_BUILD_ID: " ",
      BIOMNI_DEPLOYED_AT: "",
    });
    assert.deepEqual(body.build, { commit: null, buildId: null, deployedAt: null });
  });

  it("lets the generic commit through when the deploy commit is blank", async () => {
    // Blank and absent have to mean the same thing: a deploy that injects an
    // empty BIOMNI_BUILD_COMMIT must not hide the sha it did stamp in GIT_COMMIT.
    const { body } = await health({ BIOMNI_BUILD_COMMIT: "   ", GIT_COMMIT: "84a558accd48b96e07080418030a2dc0630c65de" });
    assert.equal(body.build.commit, "84a558accd48b96e07080418030a2dc0630c65de");
  });

  it("reads the env per request rather than at build time", async () => {
    const first = await health({ BIOMNI_BUILD_COMMIT: "aaa111" });
    const second = await health({ BIOMNI_BUILD_COMMIT: "bbb222" });
    assert.equal(first.body.build.commit, "aaa111");
    assert.equal(second.body.build.commit, "bbb222");
  });
});
