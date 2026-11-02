import { constants, closeSync, fchmodSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { freezeExecutionManifest, type ExecutionManifestInput } from "../../src/lib/references/nextflow/execution-manifest";

/**
 * Build a local test fixture, not a sandbox or an execution authorization.
 * The root and its ancestors must remain trusted and stable throughout the call;
 * no adversarial same-UID process may race path operations or cleanup. A
 * same-UID process can still mutate these paths after this function returns.
 * Production execution requires an independently verified, protected mount and
 * must revalidate at the actual execution boundary.
 */
export function materializeExecutionFixture(input: ExecutionManifestInput, trustedPortableHash: string, expectedApprovalHash: string, privateRoot: string) {
  if (process.platform !== "linux" || typeof process.getuid !== "function" || constants.O_NOFOLLOW === undefined) throw new Error("nextflow_materialization_platform_unsupported");
  // Validate size and structure before deep-copying untrusted candidate bytes.
  freezeExecutionManifest(input, trustedPortableHash);
  const isShared = (v: unknown) => v instanceof Uint8Array && typeof SharedArrayBuffer !== "undefined" && v.buffer instanceof SharedArrayBuffer;
  if (isShared(input.params) || (Array.isArray(input.files) && input.files.some((f) => f && isShared(f.content)))) throw new Error("nextflow_materialization_shared_bytes_unsupported");
  const copyBytes = (v: string | Uint8Array) => typeof v === "string" ? v : Buffer.from(v);
  const source: ExecutionManifestInput = {
    identity: { ...input.identity }, runtime: { ...input.runtime }, resources: { ...input.resources },
    containers: input.containers.map((v) => ({ ...v })), inputs: input.inputs.map((v) => ({ ...v })),
    files: input.files.map((f) => ({ ...f, content: copyBytes(f.content) })), params: copyBytes(input.params),
  };
  const snapshot = freezeExecutionManifest(source, trustedPortableHash);
  if (source.inputs.length !== 0) throw new Error("nextflow_materialization_inputs_unsupported");
  if (!/^[0-9a-f]{64}$/.test(expectedApprovalHash) || snapshot.hash !== expectedApprovalHash) throw new Error("nextflow_materialization_approval_mismatch");
  if (!path.isAbsolute(privateRoot)) throw new Error("nextflow_materialization_root_invalid");
  const resolved = path.resolve(privateRoot);
  const rootStat = lstatSync(resolved);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || rootStat.uid !== process.getuid() || (rootStat.mode & 0o077) !== 0 || realpathSync(resolved) !== resolved) throw new Error("nextflow_materialization_root_invalid");
  const dir = mkdtempSync(path.join(resolved, "nf-fixture-"));
  const created = lstatSync(dir);
  try {
    const toBytes = (value: string | Uint8Array) => typeof value === "string" ? Buffer.from(value, "utf8") : Buffer.from(value);
    const byPath = new Map(source.files.map((file) => [file.path, toBytes(file.content)]));
    const entries = [...snapshot.manifest.files, { path: snapshot.manifest.params.path, sha256: snapshot.manifest.params.sha256, size: snapshot.manifest.params.size, mode: 0o444 }];
    byPath.set(snapshot.manifest.params.path, toBytes(source.params));
    for (const entry of entries) {
      const dest = path.join(dir, ...entry.path.split("/"));
      mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
      const fd = openSync(dest, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try {
        writeFileSync(fd, byPath.get(entry.path)!);
        fchmodSync(fd, entry.mode);
        const stat = fstatSync(fd);
        const data = Buffer.alloc(entry.size);
        let offset = 0;
        while (offset < data.length) {
          const count = readSync(fd, data, offset, data.length - offset, offset);
          if (count === 0) break;
          offset += count;
        }
        if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o777) !== entry.mode || stat.size !== entry.size || offset !== data.length || createHash("sha256").update(data).digest("hex") !== entry.sha256) throw new Error("nextflow_materialization_mismatch");
      } finally { closeSync(fd); }
    }
    return { directory: dir, manifestHash: snapshot.hash };
  } catch (error) {
    try {
      const current = lstatSync(dir);
      if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== created.dev || current.ino !== created.ino) throw new Error("nextflow_materialization_cleanup_identity_changed");
      rmSync(dir, { recursive: true, force: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "nextflow_materialization_cleanup_failed");
    }
    throw error;
  }
}
