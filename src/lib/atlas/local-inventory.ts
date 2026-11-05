import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { isAbsolute, join, parse, resolve } from "node:path";
import { validateAtlasContract, type AtlasContractV2, type AtlasEvidenceContract } from "./evidence-contract";

const MAX_BYTES = 1024 * 1024;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export type AtlasInventory =
  | { status: "unconfigured" | "invalid"; authorization: "unverified"; availability: "unavailable" }
  | { status: "structurally_valid"; authorization: "unverified"; availability: "unavailable"; sourceId: string; selfReportedVersion: string; fileSha256: string; citationCount: number; assertionCount: number; dimensionCount: number };
const empty = (status: "unconfigured" | "invalid"): AtlasInventory => ({ status, authorization: "unverified", availability: "unavailable" });

type PinnedRead =
  | { status: "ok"; bytes: Buffer; sha256: string }
  | { status: "unconfigured" | "invalid" | "missing" };

function validConfig(root: string | undefined, pin: string | undefined): boolean {
  return !!root && !!pin && isAbsolute(root) && !/^(?:\\\\|\/\/)/.test(root) &&
    !(process.platform === "win32" && !/^[A-Za-z]:[\\/]/.test(root)) && /^[a-f0-9]{64}$/.test(pin);
}

/**
 * Root and expected digest are deployment configuration, never request input.
 * Rejects observed symlinks, compares metadata before and after the read, and
 * hashes the same bytes it parses.
 */
async function readPinnedFile(root: string | undefined, pin: string | undefined, name: string): Promise<PinnedRead> {
  if (!root && !pin) return { status: "unconfigured" };
  if (!validConfig(root, pin)) return { status: "invalid" };
  try {
    const absolute = resolve(root as string);
    const parsed = parse(absolute);
    let part = parsed.root;
    for (const segment of absolute.slice(parsed.root.length).split(/[\\/]/).filter(Boolean)) {
      part = join(part, segment);
      const entry = await lstat(part);
      if (entry.isSymbolicLink() || !entry.isDirectory()) return { status: "invalid" };
    }
    const path = join(absolute, name);
    const entry = await lstat(path);
    if (entry.isSymbolicLink() || !entry.isFile()) return { status: "missing" };
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const before = await file.stat();
      if (!before.isFile() || before.size > MAX_BYTES || before.size !== entry.size || before.dev !== entry.dev || before.ino !== entry.ino || before.mtimeMs !== entry.mtimeMs) return { status: "invalid" };
      const buffer = Buffer.alloc(MAX_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
        if (!bytesRead) break;
        length += bytesRead;
      }
      const after = await file.stat();
      if (length > MAX_BYTES || length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.dev !== before.dev || after.ino !== before.ino) return { status: "invalid" };
      const bytes = Buffer.from(buffer.subarray(0, length));
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (hash !== pin) return { status: "invalid" };
      return { status: "ok", bytes, sha256: hash };
    } finally { await file.close(); }
  } catch { return { status: "invalid" }; }
}

export type AtlasSnapshot =
  | { inventory: AtlasInventory }
  | {
    inventory: Extract<AtlasInventory, { status: "structurally_valid" }>;
    contract: AtlasContractV2 | AtlasEvidenceContract;
    datasetSha256: string;
    grant: { bytes: Buffer | null };
  };

/** Full read used by the serving path: structure, exact bytes and the optional grant file. */
export async function readAtlasSnapshot(root: string | undefined, pin: string | undefined, grantPin: string | undefined): Promise<AtlasSnapshot> {
  const read = await readPinnedFile(root, pin, "atlas-evidence.json");
  if (read.status !== "ok") return { inventory: empty(read.status === "missing" ? "invalid" : read.status) };
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(read.bytes)); }
  catch { return { inventory: empty("invalid") }; }
  if (validateAtlasContract(value).status !== "structurally_valid") return { inventory: empty("invalid") };
  const contract = value as AtlasContractV2 | AtlasEvidenceContract;
  if (!LABEL.test(contract.dataset.sourceId) || !LABEL.test(contract.dataset.version)) return { inventory: empty("invalid") };
  const grant = await readPinnedFile(root, grantPin, "atlas-grant.json");
  return {
    inventory: {
      status: "structurally_valid",
      authorization: "unverified",
      availability: "unavailable",
      sourceId: contract.dataset.sourceId,
      selfReportedVersion: contract.dataset.version,
      fileSha256: read.sha256,
      citationCount: contract.citations.length,
      assertionCount: contract.evidence.length,
      dimensionCount: contract.method.dimensions.length,
    },
    contract,
    datasetSha256: read.sha256,
    grant: { bytes: grant.status === "ok" ? grant.bytes : null },
  };
}

/** Root and expected digest are deployment configuration, never request input. */
export async function inspectLocalAtlas(root: string | undefined, pin: string | undefined): Promise<AtlasInventory> {
  const read = await readPinnedFile(root, pin, "atlas-evidence.json");
  if (read.status !== "ok") return empty(read.status === "missing" ? "invalid" : read.status);
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(read.bytes));
    if (validateAtlasContract(value).status !== "structurally_valid") return empty("invalid");
    const data = value as AtlasEvidenceContract;
    if (!LABEL.test(data.dataset.sourceId) || !LABEL.test(data.dataset.version)) return empty("invalid");
    return { status: "structurally_valid", authorization: "unverified", availability: "unavailable", sourceId: data.dataset.sourceId, selfReportedVersion: data.dataset.version, fileSha256: read.sha256, citationCount: data.citations.length, assertionCount: data.evidence.length, dimensionCount: data.method.dimensions.length };
  } catch { return empty("invalid"); }
}
