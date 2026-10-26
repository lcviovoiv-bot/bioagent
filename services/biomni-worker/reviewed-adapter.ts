import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { readReviewedSequence } from "@/lib/agent/runtime/reviewed-input";
import { stageRunArtifact } from "@/lib/agent/runtime/artifact-storage";
import type { ApprovedExecution, ExecutionResult } from "./adapter";

export class ReviewedExecutionStopped extends Error {}

/** Fixed upstream tool dispatch; no model-generated code, shell or arbitrary module import. */
export async function executeReviewedTool(input: ApprovedExecution): Promise<ExecutionResult> {
  try { return await executeFixedTool(input); }
  catch (error) {
    // Every rejection is before spawn or after the awaited close below.
    // This proof applies only to the fixed source function with no descendants.
    throw error instanceof ReviewedExecutionStopped ? error : new ReviewedExecutionStopped(error instanceof Error ? error.message : "reviewed_tool_failed");
  }
}

/** Reviewed upstream tools and the fixed argument surface each one accepts. */
const REVIEWED_TOOLS: Record<string, { allowedArgs: readonly string[]; sequenceArg: string; artifact: string }> = {
  find_restriction_sites: { allowedArgs: ["enzymes", "is_circular"], sequenceArg: "dna_sequence", artifact: "restriction-sites.json" },
  pcr_simple: { allowedArgs: ["forward_primer", "reverse_primer", "circular"], sequenceArg: "sequence", artifact: "pcr-simple.json" },
};

export async function prepareReviewedTool(input: ApprovedExecution) {
  const params = input.plan.params as Record<string, unknown>;
  const reviewedTool = params.reviewedTool;
  if (typeof reviewedTool !== "string" || !(reviewedTool in REVIEWED_TOOLS) || input.budget.maxToolCalls < 1) throw new Error("reviewed_tool_not_allowed");
  const spec = REVIEWED_TOOLS[reviewedTool];
  const uploaded = await readReviewedSequence({ userId: input.userId, projectId: input.projectId, params });
  const args = params.biomniArgs;
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("reviewed_arguments_invalid");
  const allowed = args as Record<string, unknown>;
  if (Object.keys(allowed).some((key) => !spec.allowedArgs.includes(key))) throw new Error("reviewed_arguments_invalid");
  return { tool: reviewedTool, args: { ...allowed, [spec.sequenceArg]: uploaded.sequence }, uploaded, artifact: spec.artifact };
}

async function executeFixedTool(input: ApprovedExecution): Promise<ExecutionResult> {
  const python = process.env.BIOGENIUS_BIOMNI_TOOL_PYTHON?.trim();
  if (!python) throw new Error("reviewed_python_unconfigured");
  const prepared = await prepareReviewedTool(input);
  const { tool: reviewedTool, uploaded } = prepared;
  const request = JSON.stringify({ tool: reviewedTool, args: prepared.args });
  await input.onEvent("tool_start", { toolName: reviewedTool, executor: "locked-upstream-python", inputFileId: uploaded.fileId, inputSha256: uploaded.sha256 });
  const output = await new Promise<string>((resolveOutput, reject) => {
    let outcomeError: Error | null = null;
    let outputText = "";
    const child = execFile(python, ["-I", "-B", resolve("services/biomni-worker/reviewed_tool.py")], {
      timeout: Math.max(1, Math.min(60_000, input.budget.cpuSeconds * 1000)),
      maxBuffer: 4 * 1024 * 1024, windowsHide: true, signal: input.signal, encoding: "utf8",
      env: { NODE_ENV: process.env.NODE_ENV, SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TMP, PYTHONDONTWRITEBYTECODE: "1" },
    }, (error, stdout) => {
      outcomeError = error;
      outputText = stdout;
    });
    // In particular, an AbortError alone is not exit confirmation. This fixed
    // function spawns no descendants; wait for the actual child close event.
    child.once("close", () => {
      if (outcomeError) reject(new ReviewedExecutionStopped(input.signal.aborted ? "reviewed_tool_cancelled" : "reviewed_tool_failed"));
      else resolveOutput(outputText);
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(request);
  });
  return collectReviewedResult(input, prepared, output);
}

export async function collectReviewedResult(input: ApprovedExecution, prepared: Awaited<ReturnType<typeof prepareReviewedTool>>, output: string): Promise<ExecutionResult> {
  const { tool: reviewedTool, uploaded } = prepared;
  if (input.signal.aborted) throw new ReviewedExecutionStopped("reviewed_tool_cancelled");
  const result = JSON.parse(output) as { tool?: unknown; result?: unknown; provenance?: unknown };
  if (result.tool !== reviewedTool || !result.result || !result.provenance) throw new Error("reviewed_result_invalid");
  if (typeof result.provenance !== "object" || Array.isArray(result.provenance)) throw new Error("reviewed_provenance_invalid");
  const provenance = result.provenance as Record<string, unknown>;
  const lock = JSON.parse(await readFile(resolve("services/biomni-worker/SOURCE.lock.json"), "utf8")) as { files: Record<string, string> };
  if (provenance.source !== "upstream/biomni/biomni/tool/molecular_biology.py" ||
      provenance.sourceSha256 !== lock.files["biomni/tool/molecular_biology.py"] ||
      typeof provenance.biopythonVersion !== "string" || !/^\d+\.\d+(?:\.\d+)?$/.test(provenance.biopythonVersion)) {
    throw new Error("reviewed_provenance_invalid");
  }
  const bytes = Buffer.from(JSON.stringify({ ...result, input: { fileId: uploaded.fileId, sha256: uploaded.sha256 } }, null, 2) + "\n");
  const manifest = await stageRunArtifact({ runId: input.runId, ownerUserId: input.userId, projectId: input.projectId, name: prepared.artifact, mediaType: "application/json", bytes, origin: { kind: "worker", runId: input.runId } });
  try { await input.onEvent("tool_result", { toolName: reviewedTool, sha256: manifest.sha256, sizeBytes: manifest.sizeBytes, provenance: result.provenance }); }
  catch (error) { throw new ReviewedExecutionStopped(error instanceof Error ? error.message : "reviewed_event_failed"); }
  return { text: output.trim(), artifacts: [{ ...manifest, metadata: { origin: manifest.origin, provenance: result.provenance, inputSha256: uploaded.sha256 } }] };
}
