/**
 * Server-only helper that attaches the EU AI Act declaration to an export
 * package directory (B6-7).
 *
 * Kept out of the route so the filesystem behaviour is testable without a
 * database: the route only decides *whether* the controls are on, this helper
 * decides where the file goes and fails soft when the export directory does not
 * exist (in that case the delivery must fail for its own, pre-existing reason —
 * the declaration alone is never a valid package).
 */

import { access, writeFile } from "fs/promises";
import { join } from "path";
import { aiExportDeclarationText, EU_EXPORT_DECLARATION_FILENAME } from "./eu-ai-act-view";

/**
 * Writes `AI-DECLARATION.txt` into `outDir` when `enabled`.
 * Returns the file name on success, `null` when disabled or unable to write.
 */
export async function attachAiExportDeclaration(
  outDir: string,
  enabled: boolean,
  generatedAt?: Date,
): Promise<string | null> {
  if (!enabled) return null;
  try {
    await access(outDir);
    await writeFile(join(outDir, EU_EXPORT_DECLARATION_FILENAME), aiExportDeclarationText(generatedAt), "utf8");
    return EU_EXPORT_DECLARATION_FILENAME;
  } catch {
    return null;
  }
}
