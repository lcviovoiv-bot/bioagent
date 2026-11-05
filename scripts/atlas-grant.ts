#!/usr/bin/env tsx
/**
 * Atlas data-source grant tooling.
 *
 *   tsx scripts/atlas-grant.ts digest --dir <dataset-dir>
 *   tsx scripts/atlas-grant.ts issue  --dir <dataset-dir> --app target-atlas --purpose internal_validation --days 30
 *   tsx scripts/atlas-grant.ts verify --dir <dataset-dir>
 *
 * The signing key comes from BIOMNI_ATLAS_GRANT_KEY (64 hex characters) or --key.
 * `issue` writes atlas-grant.json next to atlas-evidence.json and prints the
 * exact deployment pins. `verify` performs the same checks the server performs.
 */
import { readFileSync, writeFileSync, statSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { canonicalJson, sha256Hex } from "../src/lib/atlas/canonical";
import { signGrant, verifyAtlasGrant, parseGrantKey, ATLAS_REQUIRED_SCOPES, type AtlasGrant } from "../src/lib/atlas/authorization";
import { validateAtlasContract, ATLAS_PURPOSES, type AtlasContractV2, type AtlasPurpose } from "../src/lib/atlas/evidence-contract";

const MAX = 1024 * 1024;
const args = process.argv.slice(2);
const command = args[0];
const flag = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

function fail(message: string): never {
  console.error(`atlas-grant: ${message}`);
  process.exit(1);
}

function loadDataset(dir: string): { bytes: Buffer; contract: AtlasContractV2 } {
  const path = join(resolve(dir), "atlas-evidence.json");
  if (!existsSync(path)) fail(`missing ${path}`);
  if (statSync(path).size > MAX) fail("dataset exceeds 1 MiB");
  const bytes = readFileSync(path);
  let value: unknown;
  try { value = JSON.parse(bytes.toString("utf8")); } catch { fail("dataset is not valid JSON"); }
  if (validateAtlasContract(value).status !== "structurally_valid") fail("dataset fails contract validation");
  if (!value || typeof value !== "object" || (value as { schemaVersion?: number }).schemaVersion !== 2) fail("dataset must declare schemaVersion 2");
  return { bytes, contract: value as AtlasContractV2 };
}

function iso(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function key(): Buffer {
  const raw = flag("key") ?? process.env.BIOMNI_ATLAS_GRANT_KEY;
  const parsed = parseGrantKey(raw);
  if (!parsed) fail("BIOMNI_ATLAS_GRANT_KEY must be 64 hex characters");
  return parsed;
}

function digestCommand(): void {
  const dir = flag("dir") ?? fail("--dir is required");
  const { bytes, contract } = loadDataset(dir);
  console.log(JSON.stringify({
    datasetSha256: sha256Hex(bytes),
    grantSha256: existsSync(join(resolve(dir), "atlas-grant.json")) ? sha256Hex(readFileSync(join(resolve(dir), "atlas-grant.json"))) : null,
    sourceId: contract.dataset.sourceId,
    version: contract.dataset.version,
    targets: contract.targets.length,
    dimensions: contract.method.dimensions.length,
  }, null, 2));
}

function issueCommand(): void {
  const dir = flag("dir") ?? fail("--dir is required");
  const app = flag("app") ?? fail("--app is required");
  const purpose = (flag("purpose") ?? "internal_validation") as AtlasPurpose;
  if (!ATLAS_PURPOSES.includes(purpose)) fail(`--purpose must be one of ${ATLAS_PURPOSES.join(", ")}`);
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(app)) fail("--app must be a lowercase application id");
  const days = Number(flag("days") ?? "30");
  if (!Number.isFinite(days) || days <= 0 || days > 365) fail("--days must be between 1 and 365");
  const { bytes, contract } = loadDataset(dir);
  if (contract.authorization.principal !== app) fail(`dataset declares principal ${contract.authorization.principal}, not ${app}`);
  if (contract.authorization.purpose !== purpose) fail(`dataset declares purpose ${contract.authorization.purpose}, not ${purpose}`);

  const grant: AtlasGrant = {
    schemaVersion: 1,
    // Prefer the id the dataset already references so the served payload and the
    // signed grant cannot drift apart.
    grantId: flag("grant-id") ?? contract.authorization.grantId ?? `grant-${randomUUID()}`,
    principal: app,
    datasetSha256: sha256Hex(bytes),
    purpose,
    scopes: [...ATLAS_REQUIRED_SCOPES],
    issuedAt: iso(0),
    expiresAt: iso(days),
    revokedAt: null,
    issuedBy: flag("issuer") ?? "deployment-operator",
    notes: flag("notes"),
  };
  const envelope = signGrant(grant, key());
  const out = flag("out") ?? join(resolve(dir), "atlas-grant.json");
  writeFileSync(out, `${canonicalJson(envelope)}\n`, { mode: 0o600 });
  const grantBytes = readFileSync(out);
  const envKey = app.toUpperCase().replace(/-/g, "_");
  console.log(JSON.stringify({
    written: out,
    grantId: grant.grantId,
    datasetSha256: grant.datasetSha256,
    grantSha256: sha256Hex(grantBytes),
    deploymentEnv: {
      [`BIOMNI_ATLAS_DATA_ROOT_${envKey}`]: resolve(dir),
      [`BIOMNI_ATLAS_DATA_SHA256_${envKey}`]: grant.datasetSha256,
      [`BIOMNI_ATLAS_GRANT_SHA256_${envKey}`]: sha256Hex(grantBytes),
      BIOMNI_ATLAS_GRANT_KEY: "<64-hex secret, keep out of the dataset directory>",
    },
  }, null, 2));
}

function verifyCommand(): void {
  const dir = flag("dir") ?? fail("--dir is required");
  const { bytes, contract } = loadDataset(dir);
  const grantPath = join(resolve(dir), "atlas-grant.json");
  if (!existsSync(grantPath)) fail("missing atlas-grant.json; run issue first");
  const grantBytes = readFileSync(grantPath);
  const result = verifyAtlasGrant({
    bytes: grantBytes,
    pin: sha256Hex(grantBytes),
    key: flag("key") ?? process.env.BIOMNI_ATLAS_GRANT_KEY,
    appId: contract.authorization.principal,
    datasetSha256: sha256Hex(bytes),
    purpose: contract.authorization.purpose,
    requiredScopes: ATLAS_REQUIRED_SCOPES,
  });
  if (!result.ok) {
    console.log(JSON.stringify({ ok: false, code: result.code }, null, 2));
    process.exit(2);
  }
  console.log(JSON.stringify({
    ok: true,
    grantId: result.grant.grantId,
    principal: result.grant.principal,
    purpose: result.grant.purpose,
    expiresAt: result.grant.expiresAt,
    scopes: result.grant.scopes,
    datasetSha256: sha256Hex(bytes),
    grantSha256: sha256Hex(grantBytes),
  }, null, 2));
}

switch (command) {
  case "digest": digestCommand(); break;
  case "issue": issueCommand(); break;
  case "verify": verifyCommand(); break;
  default:
    console.error("usage: tsx scripts/atlas-grant.ts digest|issue|verify --dir <dir> [--app <id>] [--purpose <p>] [--days <n>] [--key <hex>]");
    process.exit(1);
}
