import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { stageRunArtifact } from "@/lib/agent/runtime/artifact-storage";
import { stageApprovedInputs, type StagedInputsSnapshot } from "@/lib/agent/runtime/input-staging";
import { ARTIFACT_NAME_MAX_BYTES_WIDE, isValidArtifactName } from "@/lib/agent/runtime/artifact-name";
import type { ApprovedExecution, ExecutionResult } from "./adapter";

export const SCIENTIFIC_DATA_POLICY = "sealed-inputs-artifacts-v1";
export const MAX_SCIENTIFIC_INPUT_FILES = 12;
export const MAX_SCIENTIFIC_INPUT_BYTES = 256 * 1024 * 1024;
export const MAX_SCIENTIFIC_OUTPUT_FILES = 16;
export const MAX_SCIENTIFIC_OUTPUT_FILE_BYTES = 16 * 1024 * 1024;
export const MAX_SCIENTIFIC_OUTPUT_BYTES = 32 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_FILE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const OUTPUT_TYPES: Record<string, string> = {
  csv: "text/csv", tsv: "text/tab-separated-values", json: "application/json",
  txt: "text/plain", png: "image/png", pdf: "application/pdf",
};

export type ScientificInputIdentity = {
  runId: string; revision: number; inputHash: string; ownerId: string; projectId: string;
  fileId: string; name: string; sha256: string; sizeBytes: number;
};
export type ScientificInputReceipt = { fileId: string; receiptId: string; identityDigest: string };
export type ScientificWireExtras = {
  stagedInputs: { runId: string; revision: number; inputHash: string; ownerId: string; projectId: string; inputs: ScientificInputIdentity[] };
  inputReceipts: ScientificInputReceipt[];
};

export function scientificDataPolicyEnabled(): boolean {
  return process.env.BIOMNI_A1_DATA_POLICY?.trim() === SCIENTIFIC_DATA_POLICY;
}

export function authorizedDataPlaneLoopback(): boolean {
  return process.env.BIOMNI_A1_AUTHORIZED_DATA_PLANE?.trim() === "loopback";
}

function fail(code: string): never { throw new Error(code); }

function inputUploadFailed(): never { throw new Error("scientific_input_upload_failed"); }

/** One bounded line per refused remote seam; machine strings only, never bytes. */
function traceScientific(stage: string, subject: string, detail: unknown): void {
  const text = detail instanceof Error ? `${detail.name}:${detail.message}` : String(detail ?? "");
  console.error("scientific_execute_failed", stage, subject.slice(0, 80), text.replace(/\s+/g, " ").slice(0, 200));
}

/**
 * One bounded line per refused upload: stage, file name, and either the error
 * code or the HTTP status plus the server's own short code. Never the bytes,
 * never the token — the run keeps failing with the same stable code, this only
 * makes the reason visible to whoever has to fix the A1 side.
 */
function reportUploadFailure(stage: "transport" | "status" | "body" | "receipt", name: string, detail: unknown): void {
  const text = detail instanceof Error ? `${detail.name}:${detail.message}` : String(detail ?? "");
  console.error("scientific_input_upload_failed", stage, name.slice(0, 80), text.replace(/\s+/g, " ").slice(0, 200));
}

/**
 * The refusal body is remotely controlled, so it is read to a fixed ceiling
 * rather than buffered whole: only the server's short error code is wanted, and
 * a hostile or wedged peer must not be able to grow this process's heap.
 */
export async function readTextLimited(response: Response, maxBytes: number): Promise<string> {
  const stream = response.body;
  if (!stream) return "";
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8");
  let text = "";
  try {
    while (text.length < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return text.slice(0, maxBytes);
}

function assertSnapshotMatches(snapshot: StagedInputsSnapshot | undefined, expected: StagedInputsSnapshot, run: ApprovedExecution) {
  if (!snapshot || snapshot.schema !== 1 || snapshot.runId !== run.runId || snapshot.revision !== run.revision ||
      snapshot.inputHash !== run.inputHash || snapshot.ownerId !== run.userId || snapshot.projectId !== run.projectId ||
      !Array.isArray(snapshot.inputs) || snapshot.inputs.length !== expected.inputs.length) fail("scientific_input_snapshot_mismatch");
  for (let i = 0; i < expected.inputs.length; i += 1) {
    const actual = snapshot.inputs[i];
    const derived = expected.inputs[i];
    if (!actual || actual.fileId !== derived.fileId || actual.name !== derived.name ||
        actual.sha256.toLowerCase() !== derived.sha256 || actual.sizeBytes !== derived.sizeBytes || actual.isolation !== "contract_only") {
      fail("scientific_input_snapshot_mismatch");
    }
  }
}

async function readJsonLimited(response: Response, maxBytes = 32 * 1024): Promise<Record<string, unknown>> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) fail("scientific_rpc_response_invalid");
  if (!response.body) fail("scientific_rpc_response_invalid");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel().catch(() => undefined); fail("scientific_rpc_response_invalid"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("scientific_rpc_response_invalid");
    return value as Record<string, unknown>;
  } catch { return fail("scientific_rpc_response_invalid"); }
}

export async function prepareScientificInputs(
  input: ApprovedExecution, frozen: StagedInputsSnapshot | undefined, base: string, token: string,
  options: { blobsRoot?: string } = {},
): Promise<ScientificWireExtras> {
  if (!scientificDataPolicyEnabled()) fail("input_staging_adapter_unavailable");
  if (!UUID.test(input.runId) || !Number.isSafeInteger(input.revision) || input.revision < 1 || !SHA256.test(input.inputHash)) fail("scientific_input_identity_invalid");
  const ownTemp = await mkdtemp(join(tmpdir(), "biomni-a1-input-"));
  try {
    const staged = await stageApprovedInputs({
      runId: input.runId, ownerId: input.userId, projectId: input.projectId, inputHash: input.inputHash,
      revision: input.revision, params: planParams(input.plan), maxFiles: MAX_SCIENTIFIC_INPUT_FILES,
      maxInputBytes: MAX_SCIENTIFIC_INPUT_BYTES, stagingRoot: ownTemp, ...(options.blobsRoot ? { blobsRoot: options.blobsRoot } : {}),
    });
    assertSnapshotMatches(frozen, staged.snapshot, input);
    const identities: ScientificInputIdentity[] = staged.snapshot.inputs.map((entry) => ({
      runId: input.runId, revision: input.revision, inputHash: input.inputHash, ownerId: input.userId,
      projectId: input.projectId, fileId: entry.fileId, name: entry.name, sha256: entry.sha256.toLowerCase(), sizeBytes: entry.sizeBytes,
    }));
    if (identities.length > MAX_SCIENTIFIC_INPUT_FILES || identities.some((entry) => !SAFE_FILE_ID.test(entry.fileId) || !SHA256.test(entry.sha256) || !Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes <= 0)) fail("scientific_input_identity_invalid");
    const receipts: ScientificInputReceipt[] = [];
    for (const identity of identities) {
      const path = staged.stagedPaths[identity.fileId];
      if (!path) fail("scientific_input_stage_missing");
      const metadata = Buffer.from(JSON.stringify(identity), "utf8").toString("base64");
      let response: Response;
      try {
        response = await fetch(new URL(`/v1/approved-runs/${input.runId}/inputs/${input.revision}/${encodeURIComponent(identity.fileId)}`, base), {
          method: "POST", headers: { authorization: `Bearer ${token}`, "content-length": String(identity.sizeBytes), "x-biomni-input-metadata": metadata },
          body: Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>, duplex: "half" as never, signal: input.signal,
        } as RequestInit);
      } catch (error) {
        // A thrown fetch and a refused upload collapsed into one opaque code,
        // so a production failure could not be told from a TLS/connection
        // problem or from the server naming its own reason. The status and the
        // server's code are both bounded machine strings; the bytes never log.
        reportUploadFailure("transport", identity.name, error);
        inputUploadFailed();
      }
      if (!response.ok) {
        const detail = await readTextLimited(response, 256).catch(() => "");
        reportUploadFailure("status", identity.name, `${response.status}:${detail.slice(0, 120)}`);
        inputUploadFailed();
      }
      let body: Record<string, unknown>;
      try { body = await readJsonLimited(response); } catch (error) { reportUploadFailure("body", identity.name, error); inputUploadFailed(); }
      if (typeof body.receiptId !== "string" || !UUID.test(body.receiptId) || typeof body.identityDigest !== "string" || !SHA256.test(body.identityDigest)) {
        reportUploadFailure("receipt", identity.name, JSON.stringify(body).slice(0, 160));
        inputUploadFailed();
      }
      receipts.push({ fileId: identity.fileId, receiptId: body.receiptId, identityDigest: body.identityDigest });
    }
    return {
      stagedInputs: { runId: input.runId, revision: input.revision, inputHash: input.inputHash, ownerId: input.userId, projectId: input.projectId, inputs: identities },
      inputReceipts: receipts,
    };
  } finally {
    await rm(ownTemp, { recursive: true, force: true }).catch(() => undefined);
  }
}

function planParams(plan: Record<string, unknown>): Record<string, unknown> {
  return plan.params && typeof plan.params === "object" && !Array.isArray(plan.params) ? plan.params as Record<string, unknown> : {};
}

function expectedOutputs(plan: Record<string, unknown>): Array<{ name: string; mediaType: string }> {
  const raw = planParams(plan).outputFiles;
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_SCIENTIFIC_OUTPUT_FILES) fail("scientific_output_manifest_invalid");
  const names = new Set<string>();
  return raw.map((value) => {
    if (typeof value !== "string" || value !== value.trim() || value.includes("/") || value.includes("\\") || value === "." || value === ".." || !isValidArtifactName(value, ARTIFACT_NAME_MAX_BYTES_WIDE)) fail("scientific_output_manifest_invalid");
    const ext = value.toLowerCase().split(".").pop() ?? "";
    const mediaType = OUTPUT_TYPES[ext];
    if (!mediaType || names.has(value)) fail("scientific_output_manifest_invalid");
    names.add(value);
    return { name: value, mediaType };
  });
}

export async function collectScientificOutputs(input: ApprovedExecution, raw: unknown, base: string, token: string): Promise<ExecutionResult["artifacts"]> {
  const expected = expectedOutputs(input.plan);
  if (!Array.isArray(raw) || raw.length !== expected.length) {
    // The artifact manifest is the contract the executor signs. Collapsing a
    // broken manifest into the caller's outcome code hid which side disagreed,
    // so name both lists here — names and counts only, never contents.
    console.error("scientific_outputs_mismatch",
      `expected=${expected.map((entry) => entry.name).join(",") || "<none>"}`,
      `actual=${Array.isArray(raw) ? raw.length : "not-array"}`,
      JSON.stringify(raw).slice(0, 200));
    fail("a1_execution_outcome_unknown");
  }
  const descriptors = raw as Array<Record<string, unknown>>;
  const totalExpected = new Map(expected.map((entry) => [entry.name, entry]));
  const seen = new Set<string>();
  const staged: NonNullable<ExecutionResult["artifacts"]> = [];
  let totalBytes = 0;
  for (const item of descriptors) {
    if (!item || typeof item !== "object" || typeof item.name !== "string" || typeof item.uri !== "string" || typeof item.sha256 !== "string" ||
        !SHA256.test(item.sha256) || !Number.isSafeInteger(item.sizeBytes) || Number(item.sizeBytes) < 0 || Number(item.sizeBytes) > MAX_SCIENTIFIC_OUTPUT_FILE_BYTES ||
        typeof item.mediaType !== "string") fail("a1_execution_outcome_unknown");
    const expectedItem = totalExpected.get(item.name);
    const match = /^biomni-rpc-artifact:([0-9a-f-]{36}):([a-f0-9]{64})$/.exec(item.uri);
    if (Object.keys(item).some((key) => !["name", "uri", "sha256", "sizeBytes", "mediaType"].includes(key)) ||
        !expectedItem || seen.has(item.name) || item.mediaType !== expectedItem.mediaType || !match || !UUID.test(match[1])) {
      console.error("scientific_output_descriptor_invalid", JSON.stringify(item).slice(0, 200),
        `expected=${expectedItem ? expectedItem.mediaType : "<unknown-name>"}`);
      fail("a1_execution_outcome_unknown");
    }
    seen.add(item.name);
    totalBytes += Number(item.sizeBytes);
    if (totalBytes > MAX_SCIENTIFIC_OUTPUT_BYTES) fail("a1_execution_outcome_unknown");
    const path = `/v1/approved-runs/${input.runId}/artifacts/${input.revision}/${match[1]}`;
    let response: Response;
    try {
      response = await fetch(new URL(path, base), { method: "GET", headers: { authorization: `Bearer ${token}`, "x-biomni-artifact-digest": match[2] }, signal: input.signal });
    } catch { fail("a1_execution_outcome_unknown"); }
    if (!response.ok || !response.body) fail("a1_execution_outcome_unknown");
    const declared = Number(response.headers.get("content-length"));
    if (!Number.isSafeInteger(declared) || declared !== item.sizeBytes || declared > MAX_SCIENTIFIC_OUTPUT_FILE_BYTES || response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== expectedItem.mediaType) fail("a1_execution_outcome_unknown");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > Number(item.sizeBytes) || size > MAX_SCIENTIFIC_OUTPUT_FILE_BYTES) { await reader.cancel().catch(() => undefined); fail("a1_execution_outcome_unknown"); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    if (size !== Number(item.sizeBytes)) fail("a1_execution_outcome_unknown");
    const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), size);
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (hash !== item.sha256) fail("a1_execution_outcome_unknown");
    const manifest = await stageRunArtifact({ runId: input.runId, ownerUserId: input.userId, projectId: input.projectId, name: item.name,
      mediaType: expectedItem.mediaType, bytes, origin: { kind: "a1-output", runId: input.runId, revision: input.revision } });
    staged.push({ name: manifest.name, uri: manifest.uri, mediaType: manifest.mediaType, sizeBytes: manifest.sizeBytes, sha256: manifest.sha256, metadata: { origin: manifest.origin } });
  }
  if (seen.size !== expected.length) fail("a1_execution_outcome_unknown");
  return staged;
}

export async function executeLoopbackAuthorizedRun(
  input: ApprovedExecution, wireExtras: ScientificWireExtras, base: string, token: string,
  digest: (snapshot: { runId: string; inputHash: string; revision: number; budget: unknown; plan: unknown; wireExtras?: Record<string, unknown> }) => string,
): Promise<ExecutionResult> {
  if (!authorizedDataPlaneLoopback()) fail("authorized_dispatch_unavailable");
  if (!wireExtras.stagedInputs.inputs.length) fail("authorized_inputs_unbound");
  const requestDigest = scientificWireRequestDigest(input, wireExtras, digest);
  const dispatchId = createHash("sha256").update(`loopback:${requestDigest}`).digest("hex");
  const body = JSON.stringify({
    runId: input.runId, inputHash: input.inputHash, revision: input.revision, budget: input.budget, plan: input.plan,
    stagedInputs: wireExtras.stagedInputs, inputReceipts: wireExtras.inputReceipts,
  });
  const holder = { executionId: input.runId, instance: "a1-loopback", startNonce: requestDigest, epoch: 1 };
  let response: Response;
  try {
    response = await fetch(new URL("/v2/authorized-runs/execute", base), {
      method: "POST", redirect: "error", signal: input.signal,
      headers: {
        authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": `${input.runId}:${input.revision}`,
        "x-biomni-execution-ticket": `BAEG2.${dispatchId}`, "x-biomni-dispatch-id": dispatchId,
        "x-biomni-execution-holder": JSON.stringify(holder), "x-biomni-request-digest": requestDigest,
      },
      body,
    });
  } catch (error) { traceScientific("transport", "loopback-execute", error); fail("a1_execution_outcome_unknown"); }
  if (response.status !== 200) {
    // The sealed plane refuses a plan it cannot express as copy/sha256 work
    // (a kernel-authored analysis declares outputFiles and no dataPlane), and
    // it says so in the body. Dropping that body left "outcome unknown" as the
    // only trace of a refusal the operator could have acted on.
    const detail = await readTextLimited(response, 240).catch(() => "");
    traceScientific("status", "loopback-execute", `${response.status}:${detail}`);
    fail("a1_execution_outcome_unknown");
  }
  const parsed = await readJsonLimited(response, 64 * 1024);
  const text = parsed.text;
  const artifacts = parsed.artifacts;
  if (parsed.status !== "completed" || typeof text !== "string" || !text.includes("/inputs/") || !Array.isArray(artifacts)) {
    traceScientific("body", "loopback-execute",
      `status=${String(parsed.status)} textHasInputs=${typeof text === "string" && text.includes("/inputs/")} artifacts=${Array.isArray(artifacts) ? artifacts.length : "not-array"}`);
    fail("a1_execution_outcome_unknown");
  }
  return { text, artifacts: artifacts as ExecutionResult["artifacts"] };
}

export function scientificWireRequestDigest(input: ApprovedExecution, wireExtras: ScientificWireExtras, digest: (snapshot: {
  runId: string; inputHash: string; revision: number; budget: unknown; plan: unknown; wireExtras?: Record<string, unknown>;
}) => string): string {
  return digest({ runId: input.runId, inputHash: input.inputHash, revision: input.revision, budget: input.budget, plan: input.plan, wireExtras });
}

export function scientificDispatchReceipt(input: ApprovedExecution, wireExtras: ScientificWireExtras, requestDigest: string, digest: (snapshot: {
  runId: string; inputHash: string; revision: number; budget: unknown; plan: unknown;
}) => string) {
  return {
    schema: 1, runId: input.runId, inputHash: input.inputHash, revision: input.revision,
    approvedPlanDigest: digest({ runId: input.runId, inputHash: input.inputHash, revision: input.revision, budget: input.budget, plan: input.plan }),
    requestDigest, stagedInputs: wireExtras.stagedInputs, inputReceipts: wireExtras.inputReceipts,
  };
}

export function safeScientificReceiptIdentity(value: unknown): value is { fileId: string; receiptId: string; identityDigest: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return Object.keys(row).length === 3 && Object.keys(row).every((key) => ["fileId", "receiptId", "identityDigest"].includes(key)) &&
    typeof row.fileId === "string" && SAFE_FILE_ID.test(row.fileId) && typeof row.receiptId === "string" && UUID.test(row.receiptId) &&
    typeof row.identityDigest === "string" && SHA256.test(row.identityDigest);
}

