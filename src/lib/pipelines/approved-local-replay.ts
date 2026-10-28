/**
 * Internal local experiment: bind a fixed transform to an owned completed run's
 * approved input and compare it with a selected owned run artifact. This is
 * not execution of the historical pipeline, a signed attestation, or a general
 * reproducibility verdict.
 * The caller must already have authenticated userId; no public route is added.
 * Blob and artifact roots, parent directories, local DB, Node executable and
 * service account must be trusted against concurrent replacement:
 * Node path checks cannot exclude parent-directory swaps or an ABA race. The
 * database checks establish matching before/after snapshots, not uninterrupted
 * immutability between them. The consumed bytes are always hash-verified.
 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { prisma } from "@/lib/db";
import { blobRoot } from "@/lib/files";
import { captureApprovedInputEvidence } from "@/lib/agent/runtime/approved-input-evidence";
import { parseStagedInputs, selectedInputFileIds } from "@/lib/agent/runtime/input-staging";
import { digest, hashPlanInputRecords } from "@/lib/agent/runtime/store";
import { validateArtifactManifest } from "@/lib/agent/runtime/artifact";
import { resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";
import { LOCAL_REPLAY_TRANSFORM, runLocalTableReplay } from "./local-replay";

if (typeof window !== "undefined") throw new Error("approved_local_replay_server_only");

const MAX_BYTES = 256 * 1024;
const MAX_EVENT_BYTES = 256 * 1024;
const MAX_OUTPUT_BYTES = 4096;
const ID = /^[A-Za-z0-9_-]{1,120}$/;
const SHA = /^[a-f0-9]{64}$/;
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const fail = (): never => { throw new Error("approved_local_replay_binding_invalid"); };

type Request = { userId: string; runId: string; fileId: string; outputArtifactId: string };

async function loadIdentity(input: Request) {
  return prisma.$transaction(async (tx) => {
    const run = await tx.agentRun.findFirst({ where: { id: input.runId, userId: input.userId, status: "completed" } });
    if (!run || !run.planId || !run.approvedPlanRevisionId || !ID.test(run.projectId) || !SHA.test(run.inputHash) || !run.engineVersion) return fail();
    const project = await tx.project.findFirst({ where: { id: run.projectId, userId: input.userId }, select: { id: true } });
    if (!project) return fail();
    const artifact = await tx.agentArtifact.findFirst({ where: { id: input.outputArtifactId, runId: run.id,
      ownerUserId: input.userId, projectId: run.projectId }, select: { id: true, runId: true, ownerUserId: true,
      projectId: true, name: true, uri: true, mediaType: true, sizeBytes: true, sha256: true, metadataJson: true, createdAt: true } });
    if (!artifact || artifact.sizeBytes <= BigInt(0) || artifact.sizeBytes > BigInt(MAX_OUTPUT_BYTES) ||
        !SHA.test(artifact.sha256) || Buffer.byteLength(artifact.metadataJson) > MAX_EVENT_BYTES) return fail();
    let metadata: Record<string, unknown>;
    try { metadata = JSON.parse(artifact.metadataJson); } catch { return fail(); }
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) ||
        !metadata.origin || typeof metadata.origin !== "object" || Array.isArray(metadata.origin)) return fail();
    const origin = metadata.origin as Record<string, unknown>;
    if (origin.runId !== run.id || !validateArtifactManifest({ ...artifact, sizeBytes: Number(artifact.sizeBytes), origin }).valid) return fail();
    const revision = await tx.agentPlanRevision.findFirst({ where: {
      id: run.approvedPlanRevisionId, runId: run.id, status: "approved", approvedByUserId: input.userId,
    } });
    if (!revision || !revision.approvedAt || revision.inputHash !== run.inputHash ||
        !Number.isSafeInteger(revision.revision) || revision.revision < 1 || Buffer.byteLength(revision.planJson) > MAX_EVENT_BYTES) return fail();
    if (origin.kind === "a1-output" && origin.revision !== revision.revision) return fail();
    if (Buffer.byteLength(run.budgetJson) > MAX_EVENT_BYTES || Buffer.byteLength(revision.budgetJson) > MAX_EVENT_BYTES) return fail();
    let runBudget: unknown;
    let revisionBudget: unknown;
    try { runBudget = JSON.parse(run.budgetJson); revisionBudget = JSON.parse(revision.budgetJson); }
    catch { return fail(); }
    if (!runBudget || typeof runBudget !== "object" || Array.isArray(runBudget) ||
        !revisionBudget || typeof revisionBudget !== "object" || Array.isArray(revisionBudget) ||
        digest(runBudget) !== digest(revisionBudget)) return fail();
    const plan = await tx.analysisPlan.findFirst({ where: { id: run.planId, projectId: run.projectId, userId: input.userId, status: "locked" } });
    if (!plan) return fail();

    let frozenPlan: Record<string, unknown>;
    try { frozenPlan = JSON.parse(revision.planJson); } catch { return fail(); }
    if (!frozenPlan || typeof frozenPlan !== "object" || Array.isArray(frozenPlan) || frozenPlan.planId !== run.planId ||
        typeof frozenPlan.pipelineId !== "string" || !frozenPlan.pipelineId ||
        !frozenPlan.params || typeof frozenPlan.params !== "object" || Array.isArray(frozenPlan.params) ||
        ![frozenPlan.cpus, frozenPlan.memMb, frozenPlan.timeSec, frozenPlan.sampleCount].every(
          (v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0,
        )) return fail();
    const params = frozenPlan.params as Record<string, unknown>;
    const ids = selectedInputFileIds(params);
    if (ids.length !== 1 || ids[0] !== input.fileId) return fail();
    const files = await tx.projectFile.findMany({
      where: { id: input.fileId, projectId: run.projectId, project: { userId: input.userId } },
      select: { id: true, name: true, kind: true, relPath: true, size: true, sha256: true }, orderBy: { id: "asc" },
    });
    if (files.length !== 1 || files[0].size <= BigInt(0) || files[0].size > BigInt(MAX_BYTES) || !SHA.test(files[0].sha256)) return fail();
    const frozenHash = hashPlanInputRecords({ id: run.planId, projectId: run.projectId,
      pipelineId: frozenPlan.pipelineId, paramsJson: JSON.stringify(params), cpus: frozenPlan.cpus as number,
      memMb: frozenPlan.memMb as number, timeSec: frozenPlan.timeSec as number, sampleCount: frozenPlan.sampleCount as number,
    }, files);
    if (frozenHash !== run.inputHash) return fail();

    // Count and bound event payload in SQLite before fetching its text. Multiple
    // approval events are ambiguous until a multi-revision policy exists.
    const eventHeads = await tx.$queryRaw<Array<{ id: string; seq: number; bytes: bigint }>>`
      SELECT id, seq, length(CAST("payloadJson" AS BLOB)) AS bytes
      FROM "AgentRunEvent" WHERE "runId" = ${run.id} AND type = 'approval_evidence' LIMIT 2`;
    if (eventHeads.length !== 1 || Number(eventHeads[0].bytes) > MAX_EVENT_BYTES) return fail();
    const event = await tx.agentRunEvent.findUnique({ where: { id: eventHeads[0].id } });
    if (!event || event.runId !== run.id || event.type !== "approval_evidence" || event.seq !== eventHeads[0].seq) return fail();
    let payload: Record<string, unknown>;
    try { payload = JSON.parse(event.payloadJson); } catch { return fail(); }
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.revision !== revision.revision ||
        payload.inputHash !== run.inputHash || payload.approvedByUserId !== input.userId) return fail();
    const frozenInputs = parseStagedInputs(payload.stagedInputs);
    const currentInputs = await captureApprovedInputEvidence(tx, { planId: run.planId, runId: run.id,
      revision: revision.revision, ownerId: input.userId, projectId: run.projectId, inputHash: run.inputHash });
    if (!frozenInputs || digest(frozenInputs) !== digest(currentInputs) ||
        frozenInputs.inputs.length !== 1 || frozenInputs.inputs[0].fileId !== input.fileId) return fail();

    const file = files[0];
    const identity = {
      runId: run.id, userId: run.userId, projectId: run.projectId, status: run.status, planId: run.planId,
      inputHash: run.inputHash, engineVersion: run.engineVersion, runBudgetSha256: digest(runBudget),
      revisionBudgetSha256: digest(revisionBudget), approvedRevisionId: revision.id,
      revision: revision.revision, approvedBy: revision.approvedByUserId, approvedAt: revision.approvedAt.toISOString(),
      revisionPlanSha256: hash(revision.planJson), approvalEventId: event.id, approvalEventSeq: event.seq,
      approvalEventSha256: hash(event.payloadJson),
      file: { ...file, size: file.size.toString() },
      artifact: { ...artifact, sizeBytes: artifact.sizeBytes.toString(), createdAt: artifact.createdAt.toISOString() },
    };
    return { identity, fingerprint: digest(identity), file, artifact };
  });
}

/** One handle supplies the bytes that are both checked and sent to the child. */
async function readApprovedBytes(file: { relPath: string; size: bigint; sha256: string }, userId: string, projectId: string) {
  const root = resolve(blobRoot());
  const rel = file.relPath.replaceAll("\\", "/");
  if (isAbsolute(file.relPath) || !rel.startsWith(`${userId}/${projectId}/`) ||
      rel.split("/").some((part) => !part || part === "." || part === "..")) return fail();
  const path = resolve(root, rel);
  const inside = relative(root, path);
  if (inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return fail();
  for (let current = path; ; current = dirname(current)) {
    if ((await lstat(current)).isSymbolicLink()) return fail();
    if (current === root) break;
  }
  if (await realpath(path) !== path) return fail();
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.nlink > 1 || BigInt(before.size) !== file.size) return fail();
    const buffer = Buffer.alloc(Number(file.size) + 1);
    let read = 0;
    while (read < buffer.length) {
      const part = await handle.read(buffer, read, buffer.length - read, null);
      if (!part.bytesRead) break;
      read += part.bytesRead;
    }
    const after = await handle.stat();
    if (read !== Number(file.size) || !after.isFile() || after.nlink > 1 ||
        before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size ||
        before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) return fail();
    const bytes = buffer.subarray(0, read);
    if (hash(bytes) !== file.sha256) return fail();
    return bytes;
  } finally { await handle.close(); }
}

export async function replayApprovedInputLocally(input: Request) {
  if (!input || typeof input !== "object") return fail();
  const keys = ["userId", "runId", "fileId", "outputArtifactId"];
  const prototype = Object.getPrototypeOf(input);
  if ((prototype !== Object.prototype && prototype !== null) || Reflect.ownKeys(input).length !== keys.length ||
      Reflect.ownKeys(input).some((key) => typeof key !== "string" || !keys.includes(key)) ||
      keys.some((key) => { const descriptor = Object.getOwnPropertyDescriptor(input, key); return !descriptor || !("value" in descriptor); })) return fail();
  const { userId, runId, fileId, outputArtifactId } = input;
  if (typeof userId !== "string" || !ID.test(userId) || typeof runId !== "string" || !ID.test(runId) ||
      typeof fileId !== "string" || !ID.test(fileId) || typeof outputArtifactId !== "string" || !ID.test(outputArtifactId)) return fail();
  const request = { userId, runId, fileId, outputArtifactId };
  const before = await loadIdentity(request);
  const bytes = await readApprovedBytes(before.file, request.userId, before.identity.projectId);
  const baseline = await resolveRunArtifactBytes({ runId: before.artifact.runId, uri: before.artifact.uri,
    sha256: before.artifact.sha256, sizeBytes: before.artifact.sizeBytes });
  const observation = runLocalTableReplay({ transform: LOCAL_REPLAY_TRANSFORM, runId: before.identity.runId,
    revision: before.identity.revisionPlanSha256, input: bytes, expectedInputSha256: before.file.sha256,
    expectedOutputSha256: hash(baseline) });
  const after = await loadIdentity(request);
  if (after.fingerprint !== before.fingerprint) return fail();
  const baselineAfter = await resolveRunArtifactBytes({ runId: after.artifact.runId, uri: after.artifact.uri,
    sha256: after.artifact.sha256, sizeBytes: after.artifact.sizeBytes });
  if (!baselineAfter.equals(baseline)) return fail();
  return {
    scope: "approved-input-local-builtin-transform" as const,
    run: { id: before.identity.runId, userId: before.identity.userId, projectId: before.identity.projectId,
      engineVersion: before.identity.engineVersion, inputHash: before.identity.inputHash },
    approval: { revisionId: before.identity.approvedRevisionId, revision: before.identity.revision,
      approvedAt: before.identity.approvedAt, approvedBy: before.identity.approvedBy,
      planSha256: before.identity.revisionPlanSha256, budgetSha256: before.identity.revisionBudgetSha256,
      eventId: before.identity.approvalEventId,
      eventSeq: before.identity.approvalEventSeq, eventSha256: before.identity.approvalEventSha256 },
    input: { fileId: before.file.id, sha256: before.file.sha256, sizeBytes: Number(before.file.size) },
    baseline: { source: "selected-owned-run-artifact-bytes" as const, artifactId: before.artifact.id,
      sha256: hash(baseline), sizeBytes: baseline.length },
    limitations: [
      "Blob and artifact roots, parents, local DB, Node executable and service account must be trusted.",
      "Database bindings match before and after execution; intervening ABA changes are not excluded.",
      "The selected artifact does not prove the fixed transform was the historical pipeline.",
    ],
    bindingSha256: digest(["approved-local-replay-v2", before.fingerprint, hash(baseline), observation.bindingSha256]),
    observation,
  };
}
