import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertTenantIsolation,
  assertTenantRuntimeGate,
  buildTenantRuntimeSpec,
  renderContainerArgs,
  tenantDataLakePath,
  TenantRuntimeError,
  type TenantRuntimeSpec,
} from "../src/lib/agent/a1/tenant-runtime";

const BIOMNI = { BIOGENIUS_A1_GATE: "biomni" } satisfies NodeJS.ProcessEnv;
const FROZEN = { BIOGENIUS_A1_GATE: "frozen" } satisfies NodeJS.ProcessEnv;

const INPUT = {
  organizationId: "org_acme-01",
  image: "registry.example.com/bioagent/a1-payload@sha256:" + "a".repeat(64),
  memoryMb: 2048,
  cpus: 1.5,
  wallSeconds: 900,
};

function baseSpec(overrides: Partial<TenantRuntimeSpec> = {}): TenantRuntimeSpec {
  return { ...buildTenantRuntimeSpec(INPUT, BIOMNI), ...overrides };
}

function withoutFlag(args: string[], flag: string): string[] {
  const at = args.indexOf(flag);
  assert.notEqual(at, -1, `fixture must contain ${flag}`);
  return args.filter((_, index) => index !== at && index !== at + 1);
}

describe("tenant runtime spec", () => {
  it("builds the canonical server-side spec and ignores a caller data-lake path", () => {
    const spec = buildTenantRuntimeSpec(
      {
        ...INPUT,
        // A smuggled override must never win: the path is server-derived.
        dataLakePath: "/opt/escape",
      } as never,
      BIOMNI,
    );
    assert.deepEqual(spec, {
      organizationId: "org_acme-01",
      image: INPUT.image,
      dataLakePath: "/data/org-org_acme-01",
      memoryMb: 2048,
      cpus: 1.5,
      wallSeconds: 900,
    });
    assert.equal(tenantDataLakePath("org_acme-01"), "/data/org-org_acme-01");
  });

  it("rejects every non-conforming organization id", () => {
    for (const organizationId of ["", "a b", "a/b", "a.b", "../etc", "org$", "a".repeat(65), "org\n"]) {
      assert.throws(
        () => buildTenantRuntimeSpec({ ...INPUT, organizationId }, BIOMNI),
        (error: unknown) =>
          error instanceof TenantRuntimeError && error.code === "tenant_organization_id_invalid",
      );
    }
    // The boundary allows exactly 64 characters.
    assert.equal(buildTenantRuntimeSpec({ ...INPUT, organizationId: "a".repeat(64) }, BIOMNI).organizationId.length, 64);
  });

  it("keeps the frozen gate on the existing path", () => {
    assert.throws(
      () => buildTenantRuntimeSpec(INPUT, FROZEN),
      (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_runtime_gate_mode_denied",
    );
    assert.throws(
      () => renderContainerArgs(baseSpec(), FROZEN),
      (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_runtime_gate_mode_denied",
    );
    assert.throws(() => assertTenantRuntimeGate({ BIOGENIUS_A1_GATE: "frozen" }), /tenant_runtime_gate_mode_denied/);
    assert.doesNotThrow(() => assertTenantRuntimeGate(BIOMNI));
  });
});

describe("tenant container argument boundary", () => {
  it("renders an ephemeral, offline, read-only container with only the data lake mounted", () => {
    const spec = baseSpec();
    const args = renderContainerArgs(spec, BIOMNI);
    assert.equal(args[0], "docker");
    assert.equal(args[1], "run");
    assert.ok(args.includes("--rm"));
    assert.ok(args.includes("--read-only"));
    assert.equal(args[args.indexOf("--network") + 1], "none");
    assert.equal(args[args.indexOf("--memory") + 1], "2048m");
    assert.equal(args[args.indexOf("--cpus") + 1], "1.5");
    assert.equal(
      args[args.indexOf("--mount") + 1],
      "type=bind,source=/data/org-org_acme-01,target=/data,readonly",
    );
    assert.equal(args.at(-1), INPUT.image);
    // Exactly one bind mount (the two --tmpfs entries are not host mounts).
    assert.equal(args.filter((token) => token === "--mount" || token === "--volume" || token === "-v").length, 1);
  });

  it("never emits --privileged or a host /opt / .env mount", () => {
    const args = renderContainerArgs(baseSpec(), BIOMNI);
    assert.equal(args.some((token) => token === "--privileged" || token.startsWith("--privileged=")), false);
    assert.equal(args.some((token) => token.includes("/opt")), false);
    assert.equal(args.some((token) => token.includes(".env")), false);
    assert.equal(args.some((token) => token.includes("docker.sock")), false);
    assert.doesNotThrow(() => assertTenantIsolation(baseSpec(), args));
  });

  it("rejects a spec whose data-lake path was tampered with", () => {
    for (const dataLakePath of ["/data/org-other", "/data/org-org_acme-01/../opt", "/data/org-org_acme-01/", "/"]) {
      const spec = baseSpec({ dataLakePath });
      assert.throws(
        () => assertTenantIsolation(spec),
        (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_datalake_path_not_canonical",
      );
      assert.throws(
        () => renderContainerArgs(spec, BIOMNI),
        (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_datalake_path_not_canonical",
      );
    }
  });

  it("rejects a mount that escapes the data lake", () => {
    const spec = baseSpec();
    const args = renderContainerArgs(spec, BIOMNI);
    const at = args.indexOf("--mount");

    for (const replacement of [
      "type=bind,source=/opt/biomni,target=/data,readonly",
      "type=bind,source=/data/org-org_acme-01,target=/opt,readonly",
      "type=bind,source=/data/org-org_acme-01,target=/data",
      "type=bind,source=/data/org-org_acme-01,target=/data/readonly",
    ]) {
      const tampered = [...args];
      tampered[at + 1] = replacement;
      assert.throws(
        () => assertTenantIsolation(spec, tampered),
        (error: unknown) =>
          error instanceof TenantRuntimeError &&
          (error.code === "tenant_mount_out_of_bounds" ||
            error.code === "tenant_mount_target_invalid" ||
            error.code === "tenant_mount_not_readonly"),
      );
    }

    // An extra host mount, even one that leaves the canonical mount intact.
    assert.throws(
      () => assertTenantIsolation(spec, [...args, "-v", "/opt:/opt:ro"]),
      (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_extra_mount_forbidden",
    );
  });

  it("rejects a command vector without network isolation", () => {
    const spec = baseSpec();
    const args = renderContainerArgs(spec, BIOMNI);
    assert.throws(
      () => assertTenantIsolation(spec, withoutFlag(args, "--network")),
      (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_network_isolation_missing",
    );
    const hostNetwork = [...args];
    hostNetwork[args.indexOf("--network") + 1] = "host";
    assert.throws(
      () => assertTenantIsolation(spec, hostNetwork),
      (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_network_not_none",
    );
  });

  it("rejects a command vector without a memory limit", () => {
    const spec = baseSpec();
    const args = renderContainerArgs(spec, BIOMNI);
    assert.throws(
      () => assertTenantIsolation(spec, withoutFlag(args, "--memory")),
      (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_memory_limit_missing",
    );
    // A spec without a usable limit fails before any command can be rendered.
    assert.throws(
      () => assertTenantIsolation(baseSpec({ memoryMb: 0 })),
      (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_memory_limit_missing",
    );
    assert.throws(
      () => buildTenantRuntimeSpec({ ...INPUT, memoryMb: 0 }, BIOMNI),
      (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_memory_limit_invalid",
    );
  });

  it("rejects a privileged command vector even if it was assembled elsewhere", () => {
    const spec = baseSpec();
    const args = [...renderContainerArgs(spec, BIOMNI), "--privileged"];
    assert.throws(
      () => assertTenantIsolation(spec, args),
      (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_privilege_option_forbidden",
    );
    for (const option of ["--cap-add=SYS_ADMIN", "--device=/dev/kvm", "--env-file=/opt/.env", "--volumes-from=host"]) {
      assert.throws(
        () => assertTenantIsolation(spec, [...renderContainerArgs(spec, BIOMNI), option]),
        (error: unknown) => error instanceof TenantRuntimeError && error.code === "tenant_privilege_option_forbidden",
      );
    }
  });
});
