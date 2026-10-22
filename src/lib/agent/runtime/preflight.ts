import { auditScientificDesign, designIsSubmittable, type DesignAuditInput } from "@/lib/agent/scientific-design";
import { freezeSubmitBundle, verifySubmitBundle, type SubmitBundle } from "@/lib/references/nextflow/submit-bundle";
import type { NextflowBundleFile } from "@/lib/references/nextflow/preflight";
import { digest } from "./store";

/** Server-side checks. Client-provided verdicts are never accepted. */
export function reviewRuntimePlan(params: Record<string, unknown>, acknowledgements: unknown = []) {
  if (!Array.isArray(acknowledgements) || acknowledgements.some((x) => typeof x !== "string") || acknowledgements.length > 64) throw new Error("scientific_acknowledgements_invalid");
  const raw = params.scientificDesign;
  let checks: ReturnType<typeof auditScientificDesign> = [];
  if (raw !== undefined) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || JSON.stringify(raw).length > 2_000_000) throw new Error("scientific_design_invalid");
    const input = raw as DesignAuditInput;
    if (typeof input.formula !== "string" || input.formula.length > 300 || !Array.isArray(input.samples) || input.samples.length > 256 || input.samples.some((s) => !s || typeof s !== "object" || Object.values(s).some((x) => x !== undefined && (typeof x !== "string" || x.length > 300)))) throw new Error("scientific_design_invalid");
    if (input.countsMatrix !== undefined && (!Array.isArray(input.countsMatrix) || input.countsMatrix.length > 5000 || input.countsMatrix.some((row) => !Array.isArray(row) || row.length > 256 || row.some((x) => typeof x !== "number" || !Number.isFinite(x))))) throw new Error("scientific_design_invalid");
    if (input.thresholds !== undefined && (!input.thresholds || typeof input.thresholds !== "object" || Array.isArray(input.thresholds) || Object.values(input.thresholds).some((x) => x !== null && (typeof x !== "number" || !Number.isFinite(x))))) throw new Error("scientific_design_invalid");
    if (input.acceptanceCriteria !== undefined && (!Array.isArray(input.acceptanceCriteria) || input.acceptanceCriteria.length > 64 || input.acceptanceCriteria.some((x) => typeof x !== "string" || x.length > 2000))) throw new Error("scientific_design_invalid");
    checks = auditScientificDesign(input);
  }
  const warnings = checks.filter((check) => check.status === "warn").map((check) => check.name);
  if (acknowledgements.some((x) => !warnings.includes(x))) throw new Error("scientific_acknowledgements_invalid");
  return { checks, warnings, acknowledgedWarnings: acknowledgements as string[], submittable: designIsSubmittable(checks, acknowledgements as string[]), fingerprint: digest(checks) };
}

export function freezeRuntimeSubmission(params: Record<string, unknown>): SubmitBundle | null {
  if (params.nextflowFiles === undefined) return null;
  const files = submissionFiles(params.nextflowFiles);
  const frozen = freezeSubmitBundle(files);
  if (!frozen.ok || !frozen.bundle) throw new Error("nextflow_freeze_failed");
  return frozen.bundle;
}

export function verifyRuntimeSubmission(params: Record<string, unknown>, frozen: unknown) {
  if (params.nextflowFiles === undefined && (frozen === null || frozen === undefined)) return;
  const verified = verifySubmitBundle(submissionFiles(params.nextflowFiles), frozen as SubmitBundle | null);
  if (!verified.baselineValid || !verified.submittable) throw new Error("nextflow_approved_bundle_changed");
}

function submissionFiles(value: unknown): NextflowBundleFile[] {
  if (!Array.isArray(value) || !value.length || value.length > 256 || value.some((x) => !x || typeof x.path !== "string" || typeof x.content !== "string" || x.content.length > 1_000_000) || JSON.stringify(value).length > 4_000_000) throw new Error("nextflow_files_invalid");
  return value as NextflowBundleFile[];
}
