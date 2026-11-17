import { prisma } from "@/lib/db";
import { writeBindingParams } from "@/lib/execution/input-binding";
import { fileMentions, isIntermediateTableName, matchesFileMention, basenameOf } from "@/lib/uploads/file-identity";

/**
 * WB5S wiring — bind the researcher's cloud-drive uploads to an A1 run.
 *
 * The execution side already carries real bytes: `stageApprovedInputs` re-derives
 * every `params.inputFileIds` file, the worker uploads the verified stream and
 * keeps an `inputReceipts` receipt, and `scientific_data.resolve` materializes
 * them inside the sandbox as read-only `/inputs/<alias>`. What was missing was
 * the very first link: nothing ever put `inputFileIds` on an A1 plan, so
 * `hasStagedInputs` was always false, `approvedInputs` was always `{}`, and the
 * agent opened `/work` and `/tmp` to find nothing.
 *
 * Binding is gated on the sealed-inputs policy because that policy is what makes
 * a non-empty selection executable: without it the worker stages bytes and then
 * refuses with `input_staging_adapter_unavailable`. Turning selection on by
 * itself would convert "agent sees nothing" into "run fails", so the default
 * (policy off) keeps today's behaviour exactly.
 */

/** Must stay equal to `SCIENTIFIC_DATA_POLICY` in services/biomni-worker/scientific-data-adapter.ts. */
export const A1_INPUT_POLICY = "sealed-inputs-artifacts-v1";

/** Deliberately smaller than the worker's caps: an A1 turn should not ship a project. */
export const A1_INPUT_SELECTION_LIMIT = 4;
export const A1_INPUT_SELECTION_MAX_BYTES = 64 * 1024 * 1024;

/** Hard ceilings enforced by the worker; selection may never exceed them. */
const STAGING_MAX_FILES = 12;
const STAGING_MAX_BYTES = 256 * 1024 * 1024;
const CANDIDATE_SCAN = 60;

export function a1InputBindingEnabled(): boolean {
  return process.env.BIOGENIUS_A1_DATA_POLICY?.trim() === A1_INPUT_POLICY;
}

type Candidate = { id: string; name: string; relPath: string; size: bigint; createdAt: Date };

/**
 * Choose which uploads an A1 run may read. Pure and order-stable so the choice
 * is testable without a database.
 *
 * Rules: a file named in the request wins over recency; otherwise newest first.
 * Intermediate bookkeeping tables, empty files and anything that would blow the
 * byte budget are skipped (never truncating a file — a half file would fail the
 * approval hash), and the selection is bounded by count and bytes.
 */
export function pickA1Inputs<T extends Candidate>(
  files: T[],
  hint: string,
  opts: { limit?: number; maxBytes?: number } = {},
): T[] {
  const limit = Math.max(0, Math.min(opts.limit ?? A1_INPUT_SELECTION_LIMIT, STAGING_MAX_FILES));
  const maxBytes = Math.max(0, Math.min(opts.maxBytes ?? A1_INPUT_SELECTION_MAX_BYTES, STAGING_MAX_BYTES));
  if (!limit || !files.length) return [];

  const newestFirst = [...files].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id),
  );
  const mentions = fileMentions(hint ?? "");
  // `fileMentions` only knows a fixed extension list (tsv/csv/…/bam/docx), so a
  // named VCF/BED/GTF/FASTA upload would not be recognised. Match the literal
  // basename as well, which covers every extension the drive accepts.
  const lowerHint = (hint ?? "").toLowerCase();
  const named = newestFirst.filter((file) =>
    matchesFileMention(file, mentions) ||
    (lowerHint.length > 0 && lowerHint.includes(basenameOf(file.name).toLowerCase())),
  );
  const pool = named.length ? named : newestFirst;

  const picked: T[] = [];
  let total = BigInt(0);
  for (const file of pool) {
    if (picked.length >= limit) break;
    if (file.size <= BigInt(0)) continue;
    if (isIntermediateTableName(file.name)) continue;
    if (file.size > BigInt(maxBytes) - total) continue;
    total += file.size;
    picked.push(file);
  }
  return picked;
}

/**
 * Fill `params.inputFileIds` for an A1 proposal. An explicit selection (the task
 * card's re-pick) is never overwritten, and nothing happens while the sealed
 * policy is off.
 */
export async function bindA1Inputs(input: {
  projectId: string;
  hint?: string;
  params: Record<string, unknown>;
}): Promise<void> {
  if (!a1InputBindingEnabled()) return;
  if (Array.isArray(input.params.inputFileIds)) return;
  // Only the free-form A1 research run stages a set of inputs. A plan that names
  // one native Biomni tool is the reviewed single-file path (the sandbox requires
  // exactly one staged input), and the sealed policy refuses it outright — so
  // binding several files here would turn a valid plan into a failing one.
  if (typeof input.params.biomniTool === "string" && input.params.biomniTool.trim()) return;
  if (input.params.execution === "reviewed-upstream-tool") return;
  const files = await prisma.projectFile.findMany({
    where: { projectId: input.projectId },
    orderBy: { createdAt: "desc" },
    take: CANDIDATE_SCAN,
    select: { id: true, name: true, relPath: true, size: true, createdAt: true },
  });
  const picked = pickA1Inputs(files, input.hint ?? "");
  if (!picked.length) return;
  writeBindingParams(input.params, picked);
}
