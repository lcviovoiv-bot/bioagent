#!/usr/bin/env tsx
/**
 * Turn a licensed export into an atlas dataset.
 *
 *   tsx scripts/atlas-import.ts --app mjff \
 *     --manifest licensing/mjff/manifest.json \
 *     --matrix licensing/mjff/values.csv \
 *     --out data/atlas/licensed/mjff
 *
 * The manifest carries the licence and the method; the matrix carries the numbers.
 * The import refuses unknown columns, out-of-range values, duplicate targets and any
 * manifest whose principal is not the target application. Add `--dry-run` to check an
 * export without writing anything. `--force` overwrites an existing dataset file.
 *
 * This command does not confer rights and does not sign anything: after a successful
 * import, issue the grant with `--purpose public_display` and pin both digests before
 * switching the application to licensed mode.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildLicensedContract } from "../src/lib/atlas/import";

const MAX = 32 * 1024 * 1024;
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const dryRun = args.includes("--dry-run");
const force = args.includes("--force");

function fail(message: string): never {
  console.error(`atlas-import: ${message}`);
  process.exit(1);
}

function readLimited(path: string, label: string): Buffer {
  if (!existsSync(path)) fail(`missing ${label}: ${path}`);
  if (statSync(path).size > MAX) fail(`${label} exceeds 32 MiB`);
  return readFileSync(path);
}

function main(): void {
  const appId = flag("app") ?? fail("--app is required");
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(appId)) fail("--app must be a lowercase application id");
  const manifestPath = resolve(flag("manifest") ?? fail("--manifest is required"));
  const matrixPath = resolve(flag("matrix") ?? fail("--matrix is required"));
  const outDir = resolve(flag("out") ?? `data/atlas/licensed/${appId}`);

  const manifestBytes = readLimited(manifestPath, "manifest");
  const matrixBytes = readLimited(matrixPath, "matrix");
  let manifest: unknown;
  try { manifest = JSON.parse(manifestBytes.toString("utf8")); } catch { fail("manifest is not valid JSON"); }

  const result = buildLicensedContract({
    manifest,
    matrixText: matrixBytes.toString("utf8"),
    matrixSha256: createHash("sha256").update(matrixBytes).digest("hex"),
    appId,
  });
  if (!result.ok) fail(`${result.error}: ${result.detail}`);

  const { contract, stats } = result;
  const outPath = join(outDir, "atlas-evidence.json");
  const declared = contract.dataset.distribution ?? "internal_only";

  if (!dryRun) {
    if (existsSync(outPath) && !force) fail(`${outPath} exists; pass --force to replace it`);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(contract, null, 2)}\n`);
  }

  const envKey = appId.toUpperCase().replace(/-/g, "_");
  console.log(JSON.stringify({
    ok: true,
    dryRun,
    written: dryRun ? null : outPath,
    appId,
    distribution: declared,
    targets: stats.targets,
    dimensions: stats.dimensions,
    values: stats.values,
    missing: stats.missing,
    datasetDigest: contract.dataset.digest,
    nextSteps: declared === "public_display" ? [
      `tsx scripts/atlas-grant.ts issue --dir ${outDir} --app ${appId} --purpose public_display --days 365`,
      `pin BIOMNI_ATLAS_DATA_SHA256_${envKey} and BIOMNI_ATLAS_GRANT_SHA256_${envKey} from the command above`,
      `set BIOMNI_ATLAS_DATA_ROOT_${envKey}=${outDir}`,
      `set BIOMNI_ATLAS_APP_MODE_${envKey}=licensed`,
    ] : [
      "manifest declares internal_only: this dataset can only be served in demo mode",
      "obtain the redistribution right, set dataset.distribution to public_display, then re-import",
    ],
  }, null, 2));
}

main();
