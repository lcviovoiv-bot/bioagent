import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The test-owned database for a suite, created and pinned *before* anything else
 * is loaded.
 *
 * `src/lib/db` reads `DATABASE_URL` once, when its module is evaluated, and
 * caches the client on `globalThis`. A suite that assigns `process.env` in its
 * own body has already evaluated every one of its imports by then, so any import
 * that reaches `src/lib/db` wins and the whole suite silently runs against
 * `.env` (`prisma/dev.db`) while the fixture data lands in the database the test
 * created. The symptom is a row the test just wrote being invisible through the
 * application layer — not an obvious wrong path.
 *
 * Import this module first; ESM evaluates imports in order.
 */
const dir = mkdtempSync(join(tmpdir(), "biomni-test-db-"));
export const ownedDbDir = dir;
export const ownedDbFile = join(dir, "owned.db");
export const ownedDbUrl = `file:${ownedDbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = ownedDbUrl;
