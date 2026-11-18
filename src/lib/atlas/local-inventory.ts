import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { isAbsolute, join, parse, resolve } from "node:path";
import { validateAtlasStructure, type AtlasEvidenceContract } from "./evidence-contract";

const MAX_BYTES = 1024 * 1024;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export type AtlasInventory =
  | { status: "unconfigured" | "invalid"; authorization: "unverified"; availability: "unavailable" }
  | { status: "structurally_valid"; authorization: "unverified"; availability: "unavailable"; sourceId: string; selfReportedVersion: string; fileSha256: string; citationCount: number; assertionCount: number; dimensionCount: number };
const empty = (status: "unconfigured" | "invalid"): AtlasInventory => ({ status, authorization: "unverified", availability: "unavailable" });

/** Root and expected digest are deployment configuration, never request input. */
export async function inspectLocalAtlas(root: string | undefined, pin: string | undefined): Promise<AtlasInventory> {
  if (!root && !pin) return empty("unconfigured");
  if (!root || !pin || !isAbsolute(root) || /^(?:\\\\|\/\/)/.test(root) ||
    (process.platform === "win32" && !/^[A-Za-z]:[\\/]/.test(root)) || !/^[a-f0-9]{64}$/.test(pin)) return empty("invalid");
  try {
    const absolute = resolve(root);
    const parsed = parse(absolute);
    let part = parsed.root;
    for (const segment of absolute.slice(parsed.root.length).split(/[\\/]/).filter(Boolean)) {
      part = join(part, segment);
      const entry = await lstat(part);
      if (entry.isSymbolicLink() || !entry.isDirectory()) return empty("invalid");
    }
    const path = join(absolute, "atlas-evidence.json");
    const entry = await lstat(path);
    if (entry.isSymbolicLink() || !entry.isFile()) return empty("invalid");
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const before = await file.stat();
      if (!before.isFile() || before.size > MAX_BYTES || before.size !== entry.size || before.dev !== entry.dev || before.ino !== entry.ino || before.mtimeMs !== entry.mtimeMs) return empty("invalid");
      const buffer = Buffer.alloc(MAX_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
        if (!bytesRead) break;
        length += bytesRead;
      }
      const after = await file.stat();
      if (length > MAX_BYTES || length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.dev !== before.dev || after.ino !== before.ino) return empty("invalid");
      const bytes = buffer.subarray(0, length);
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (hash !== pin) return empty("invalid");
      const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (validateAtlasStructure(value).status !== "structurally_valid") return empty("invalid");
      const data = value as AtlasEvidenceContract;
      if (!LABEL.test(data.dataset.sourceId) || !LABEL.test(data.dataset.version)) return empty("invalid");
      return { status: "structurally_valid", authorization: "unverified", availability: "unavailable", sourceId: data.dataset.sourceId, selfReportedVersion: data.dataset.version, fileSha256: hash, citationCount: data.citations.length, assertionCount: data.evidence.length, dimensionCount: data.method.dimensions.length };
    } finally { await file.close(); }
  } catch { return empty("invalid"); }
}
