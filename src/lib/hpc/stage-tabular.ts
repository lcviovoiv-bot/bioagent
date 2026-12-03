/**
 * Tabular staging boundary.
 *
 * The runners hard-code `in/metadata.tsv`, `in/counts.tsv` and `in/table.tsv`,
 * so a comma- or semicolon-delimited upload cannot be dropped in as-is: the
 * downstream script would see one giant column. Staging therefore writes a
 * canonical TSV *copy* into the job's `in/` directory while the blob keeps the
 * bytes the user uploaded (P0-1).
 *
 * Every staging decision is recorded so a run manifest can explain why a file's
 * sha256 differs from the one in `in/`.
 */
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { decodeTable, isCanonicalTsv, toCanonicalTsv } from "@/lib/data/table-decode";

export type StagedInputNote = {
  /** Name inside the job's `in/` directory. */
  name: string;
  sourceKind: "file" | "object";
  sourceName: string;
  sourceSha256: string;
  /** sha256 of what actually landed in `in/`; equals sourceSha256 unless transcoded. */
  stagedSha256: string;
  bytes: number;
  declaredDelimiter: string | null;
  transcoded: boolean;
  bom: boolean;
  rows: number;
  columns: number;
  rowWidthMismatch: number;
};

export type StagedInput = {
  /** Bytes written to `in/<name>`. */
  bytes: Buffer;
  note: StagedInputNote;
  declaredDelimiter: string | undefined;
  transcoded: boolean;
};

export function sha256Of(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/** Files the runners open as tables; only these get transcribed. */
export function isTabularStagedName(name: string): boolean {
  return /\.(tsv|csv)$/i.test(name);
}

function noteFor(
  name: string,
  source: { kind: "file" | "object"; name: string },
  buf: Buffer,
  overrides: Partial<StagedInputNote> = {},
): StagedInputNote {
  const sha = sha256Of(buf);
  return {
    name,
    sourceKind: source.kind,
    sourceName: source.name,
    sourceSha256: sha,
    stagedSha256: sha,
    bytes: buf.length,
    declaredDelimiter: null,
    transcoded: false,
    bom: false,
    rows: 0,
    columns: 0,
    rowWidthMismatch: 0,
    ...overrides,
  };
}

/**
 * Provenance note for bytes that were already staged verbatim (e.g. a large FASTQ
 * copied straight from object storage). Never rewrites anything.
 */
export function describeStagedInput(
  name: string,
  source: { kind: "file" | "object"; name: string },
  buf: Buffer,
): StagedInputNote {
  return noteFor(name, source, buf);
}

/**
 * Write `buf` to `in/<name>`, transcribing only when the source is not already
 * canonical TSV. The caller's `buf` is never mutated.
 */
export async function stageTabularInput(
  destIn: string,
  name: string,
  buf: Buffer,
  source: { kind: "file" | "object"; name: string },
): Promise<StagedInput> {
  if (!isTabularStagedName(name)) {
    await writeFile(join(destIn, name), buf);
    return { bytes: buf, note: noteFor(name, source, buf), declaredDelimiter: undefined, transcoded: false };
  }
  const table = decodeTable(buf);
  if (!table.headers.length) {
    // An empty or headerless file stays exactly as uploaded: there is nothing
    // to canonicalise, and inventing a header would be a silent edit.
    await writeFile(join(destIn, name), buf);
    return {
      bytes: buf,
      note: noteFor(name, source, buf, { declaredDelimiter: table.delimiter, bom: table.bom }),
      declaredDelimiter: table.delimiter,
      transcoded: false,
    };
  }
  const shape = {
    declaredDelimiter: table.delimiter,
    bom: table.bom,
    rows: table.rows.length,
    columns: table.headers.length,
    rowWidthMismatch: table.rowWidthMismatch.length,
  };
  if (isCanonicalTsv(table)) {
    await writeFile(join(destIn, name), buf);
    return { bytes: buf, note: noteFor(name, source, buf, shape), declaredDelimiter: table.delimiter, transcoded: false };
  }
  const staged = Buffer.from(toCanonicalTsv(table), "utf8");
  await writeFile(join(destIn, name), staged);
  return {
    bytes: staged,
    note: noteFor(name, source, buf, {
      ...shape,
      stagedSha256: sha256Of(staged),
      bytes: staged.length,
      transcoded: true,
    }),
    declaredDelimiter: table.delimiter,
    transcoded: true,
  };
}

/** `<jobWorkDir>/in/.stage.json` — provenance for every staged input. */
export async function writeStageManifest(destIn: string, pipelineId: string, notes: StagedInputNote[]): Promise<void> {
  const body = {
    version: 1,
    pipelineId,
    transcoded: notes.some((note) => note.transcoded),
    inputs: notes,
  };
  // Best effort: a missing provenance file must never fail a paid job.
  await writeFile(join(destIn, ".stage.json"), `${JSON.stringify(body, null, 2)}\n`).catch(() => undefined);
}
