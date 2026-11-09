/**
 * Molecule input helper (WP7-g).
 *
 * Biomni enables molecular drawing with `DRAW_MOLECULE`. A full editor is a
 * third-party dependency (Ketcher is Apache-2.0 but large), so the first step is
 * the part that can ship safely: a validated SMILES field that inserts an
 * explicit, unambiguous prompt block. No chemistry is interpreted here — the
 * name says input, not canonicalization, and the SMILES is passed to the agent
 * verbatim.
 *
 * The charset check is deliberately conservative: SMILES uses a narrow ASCII
 * alphabet (atoms, bonds, ring closures, brackets, stereochemistry). Anything
 * outside it is rejected instead of being silently rewritten.
 */

export const MAX_SMILES_LENGTH = 256;

const SMILES_ALPHABET = /^[A-Za-z0-9@+\-[\]()=#$:/\\%*.]+$/;

export type SmilesError = "empty" | "too_long" | "invalid_characters";

export type SmilesResult = { ok: true; smiles: string } | { ok: false; error: SmilesError };

export function sanitizeSmiles(raw: string): SmilesResult {
  const smiles = (raw ?? "").trim();
  if (!smiles) return { ok: false, error: "empty" };
  if (smiles.length > MAX_SMILES_LENGTH) return { ok: false, error: "too_long" };
  if (!SMILES_ALPHABET.test(smiles)) return { ok: false, error: "invalid_characters" };
  return { ok: true, smiles };
}

/** The exact text inserted into the composer; keeps the structure recognizable. */
export function moleculePromptBlock(smiles: string): string {
  const parsed = sanitizeSmiles(smiles);
  if (!parsed.ok) throw new Error(`invalid_smiles:${parsed.error}`);
  return ["Molecule (SMILES):", parsed.smiles, "Please analyze this molecule."].join("\n");
}
