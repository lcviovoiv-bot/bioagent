import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";

export type ExecutionLedgerInput = {
  jobId: string;
  phase: string;
  status: string;
  adapter?: string;
  step?: number;
  command?: string;
  stdoutUri?: string;
  stderrUri?: string;
  inputManifest?: unknown;
  outputManifest?: unknown;
  evidenceKind?: string;
  error?: string;
  resources?: { cpus?: number; memMb?: number; timeSec?: number; elapsedSec?: number };
  cost?: { computeFen?: number; tokenFen?: number; actualFen?: number };
  checkReport?: unknown;
  placement?: unknown;
};

export type CheckReport = {
  schema: "biogenius.check-report/v1";
  ok: boolean;
  required: string[];
  missing: string[];
  empty: string[];
  generatedAt: string;
};

export async function appendExecutionLedger(input: ExecutionLedgerInput) {
  const commandDigest = input.command
    ? createHash("sha256").update(input.command).digest("hex")
    : "";
  const existing = await prisma.executionLedger.findFirst({
    where: {
      jobId: input.jobId,
      phase: input.phase,
      status: input.status,
      step: input.step ?? 0,
    },
    orderBy: { createdAt: "desc" },
  });
  if (existing) return existing;
  try {
    return await prisma.executionLedger.create({
    data: {
      jobId: input.jobId,
      phase: input.phase,
      status: input.status,
      adapter: input.adapter || "",
      step: input.step ?? 0,
      commandDigest,
      stdoutUri: input.stdoutUri || "",
      stderrUri: input.stderrUri || "",
      inputManifestJson: JSON.stringify(input.inputManifest ?? []),
      evidenceKind: input.evidenceKind || "",
      error: input.error || "",
      outputManifestJson: JSON.stringify({
        manifest: input.outputManifest ?? [],
        resources: input.resources ?? {},
        cost: input.cost ?? {},
        checkReport: input.checkReport ?? null,
        placement: input.placement ?? null,
      }),
      },
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return prisma.executionLedger.findFirstOrThrow({
        where: {
          jobId: input.jobId,
          phase: input.phase,
          status: input.status,
          step: input.step ?? 0,
        },
      });
    }
    throw error;
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002");
}
