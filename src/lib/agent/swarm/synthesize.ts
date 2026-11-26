/**
 * Swarm synthesis, the orchestration part: ledger -> report -> artifact -> done.
 *
 * The order is the contract, and each step exists because of a specific failure:
 *
 *  1. **Read the ledger once.** The report and the state transition are built from
 *     the same snapshot, so a member that finishes between "render" and "close"
 *     cannot make the report and the run row disagree.
 *  2. **Idempotent by pointer, not by flag.** `summaryFileId` set means the report
 *     already exists: return it and stage nothing. That is what makes a retried
 *     POST (a browser reload, a worker replay) free instead of a second artifact.
 *  3. **Stage, then record, then compare-and-set.** The bytes land first (content
 *     addressed, so a duplicate costs nothing), then the artifact row, then the CAS
 *     `synthesizing -> done`. If the CAS loses, an orphan file and an orphan row
 *     remain — harmless and visible — but `summaryFileId` can never point at a
 *     report for a run that is not `synthesizing`.
 *  4. **No model call.** The report is a mechanical summary of the ledger; spending
 *     money to narrate numbers we already have would be an unreviewed second spend
 *     and is deliberately S4b's problem, not this module's.
 *
 * The run's `summaryFileId` is an `AgentArtifact.id` recorded against the swarm's
 * `parentRunId` (the artifacts belong to the main run, which is what the Results
 * panel lists). The structured report itself rides on that artifact's
 * `metadataJson`; no schema change is needed for either.
 */
import { Buffer } from "node:buffer";

import { stageRunArtifact } from "@/lib/agent/runtime/artifact-storage";
import type { ArtifactOrigin } from "@/lib/agent/runtime/artifact";
import { parseSwarmPlan } from "./plan";
import type { SwarmLedger, SwarmStore } from "./pump";
import {
  readRoundMetric,
  synthesizeReport,
  type SynthesisInput,
  type SynthesisOutput,
  type SynthesisSummary,
} from "./synthesis";

/** The store surface synthesis needs; the full `SwarmStore` satisfies it. */
export type SynthesisStore = Pick<SwarmStore, "loadLedger" | "finishSynthesis">;

/** Where the report bytes and its artifact row go. Faked in tests. */
export interface SwarmArtifactPort {
  stage(input: {
    runId: string;
    ownerUserId: string;
    projectId: string;
    name: string;
    mediaType: string;
    bytes: Uint8Array;
    origin: ArtifactOrigin;
  }): Promise<{ uri: string; sha256: string; sizeBytes: number }>;
  record(input: {
    runId: string;
    ownerUserId: string;
    projectId: string;
    name: string;
    uri: string;
    mediaType: string;
    sizeBytes: number;
    sha256: string;
    metadataJson: string;
  }): Promise<{ id: string }>;
}

export interface SynthesizeDeps {
  store: SynthesisStore;
  artifacts: SwarmArtifactPort;
  now?: () => Date;
}

export type SynthesizeResult =
  | {
      ok: true;
      swarmId: string;
      status: string;
      /** `SwarmRun.summaryFileId`: the artifact the Results panel should open. */
      summaryFileId: string;
      artifactId: string;
      /** True when a previous call had already produced the report. */
      reused: boolean;
      /** Present only when this call rendered it; a replay returns the pointer only. */
      report?: SynthesisSummary;
    }
  | { ok: false; status: number; code: string; detail?: string };

/** Report filename inside the parent run's artifact directory. */
export function swarmReportName(swarmId: string): string {
  return `swarm-report-${swarmId}.md`;
}

/** Ledger -> the pure renderer's input. Exported so tests can pin the mapping. */
export function buildSynthesisInput(ledger: SwarmLedger): SynthesisInput {
  return {
    goal: ledger.goal,
    plan: parseSwarmPlan(ledger.planJson),
    approved: {
      maxAgents: ledger.maxAgents,
      maxRounds: ledger.maxRounds,
      concurrency: ledger.concurrency,
      budgetFen: ledger.budgetFen,
    },
    repeatIf: ledger.repeatIf,
    errorCode: ledger.errorCode,
    rounds: ledger.rounds.map((round) => ({
      index: round.index,
      status: round.status,
      note: round.note,
      bestMemberId: round.bestMemberId,
      metric: readRoundMetric(round.metricJson),
    })),
    members: ledger.members.map((member) => ({
      id: member.id,
      nodeName: member.nodeName,
      ordinal: member.ordinal,
      round: member.round,
      status: member.status,
      resultText: member.resultText,
      errorCode: member.errorCode,
      consumedFen: member.consumedFen,
      traceJson: member.traceJson,
    })),
    instantiated: ledger.instantiated,
    consumedFen: ledger.consumedFen,
  };
}

/** Production wiring: hash-verified local store + `AgentArtifact` row. */
export function createPrismaArtifactPort(): SwarmArtifactPort {
  return {
    async stage(input) {
      const manifest = await stageRunArtifact(input);
      return { uri: manifest.uri, sha256: manifest.sha256, sizeBytes: manifest.sizeBytes };
    },
    async record(input) {
      const { prisma } = await import("@/lib/db");
      const row = await prisma.agentArtifact.create({
        data: {
          runId: input.runId,
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          name: input.name,
          uri: input.uri,
          mediaType: input.mediaType,
          sizeBytes: BigInt(input.sizeBytes),
          sha256: input.sha256,
          metadataJson: input.metadataJson,
        },
        select: { id: true },
      });
      return { id: row.id };
    },
  };
}

function conflict(code: string, detail?: string): SynthesizeResult {
  return detail === undefined ? { ok: false, status: 409, code } : { ok: false, status: 409, code, detail };
}

/**
 * Turn a run in `synthesizing` into `done` with a report.
 *
 * Errors are returned, not thrown, for the same reason the pump does it: the route
 * must be able to answer 409 for a state it did not reach and 503 for storage,
 * without inspecting exception types. Only genuinely unexpected storage failures
 * escape, and the route maps them to 503.
 */
export async function synthesizeSwarm(
  deps: SynthesizeDeps,
  input: { swarmId: string; userId: string },
): Promise<SynthesizeResult> {
  const clock = deps.now ?? (() => new Date());
  const ledger = await deps.store.loadLedger(input.swarmId, input.userId);
  if (!ledger) return { ok: false, status: 404, code: "not_found" };

  // Idempotency comes first: a run whose report exists answers with that report,
  // whatever its status. Re-staging would create a second artifact for the same
  // ledger and overwrite nothing — pointless and confusing in the Results panel.
  if (ledger.summaryFileId) {
    return {
      ok: true,
      swarmId: ledger.id,
      status: ledger.status,
      summaryFileId: ledger.summaryFileId,
      artifactId: ledger.summaryFileId,
      reused: true,
    };
  }

  if (ledger.status !== "synthesizing") {
    return conflict(ledger.status === "done" ? "already_synthesized" : "not_synthesizing", ledger.status);
  }

  const rendered: SynthesisOutput = synthesizeReport(buildSynthesisInput(ledger));
  const name = swarmReportName(ledger.id);
  const bytes = Buffer.from(rendered.markdown, "utf8");
  // The artifact belongs to the main run so the Results panel lists it next to the
  // run's other outputs; only the swarm row points at it by id.
  const runId = ledger.parentRunId;
  const origin: ArtifactOrigin = { kind: "worker", runId };

  let staged: { uri: string; sha256: string; sizeBytes: number };
  try {
    staged = await deps.artifacts.stage({
      runId,
      ownerUserId: ledger.userId,
      projectId: ledger.projectId,
      name,
      mediaType: "text/markdown",
      bytes,
      origin,
    });
  } catch (error) {
    const code = typeof (error as { code?: unknown })?.code === "string" ? String((error as { code: string }).code) : "";
    return { ok: false, status: 503, code: "artifact_storage_unavailable", detail: code || undefined };
  }

  const reportJson = JSON.stringify({
    kind: "swarm-report",
    swarmId: ledger.id,
    parentRunId: ledger.parentRunId,
    mediaType: "text/markdown",
    bytes: staged.sizeBytes,
    ...rendered.summary,
  });
  const artifact = await deps.artifacts.record({
    runId,
    ownerUserId: ledger.userId,
    projectId: ledger.projectId,
    name,
    uri: staged.uri,
    mediaType: "text/markdown",
    sizeBytes: staged.sizeBytes,
    sha256: staged.sha256,
    metadataJson: reportJson,
  });

  const finished = await deps.store.finishSynthesis({
    swarmId: ledger.id,
    from: ["synthesizing"],
    summaryFileId: artifact.id,
    reportJson,
    now: clock(),
  });

  if (!finished) {
    // We lost the CAS (another writer closed it, or the run moved out of
    // `synthesizing`). Say which, from a fresh read; never retry the write.
    const current = await deps.store.loadLedger(input.swarmId, input.userId);
    if (!current) return { ok: false, status: 404, code: "not_found" };
    if (current.summaryFileId) return conflict("already_synthesized", current.summaryFileId);
    return conflict("not_synthesizing", current.status);
  }

  return {
    ok: true,
    swarmId: ledger.id,
    status: "done",
    summaryFileId: artifact.id,
    artifactId: artifact.id,
    reused: false,
    report: rendered.summary,
  };
}
