/**
 * One file, one profile.
 *
 * `saveDirectUpload` caches the derived profile in `ProjectFile.profileJson` so
 * the drive, the agent's read tool and the result card cannot disagree about how
 * many rows a file has. Files written before that cache existed (and files
 * published by a run) carry `""`. Reading them used to mean profiling on the fly
 * at each call site, which is how two code paths ended up reporting different
 * shapes for the same bytes.
 *
 * So: read the cache, and if it is missing, compute once from the stored bytes
 * and write it back — only when the row still has no profile, so a concurrent
 * upload that just wrote a newer one is never clobbered.
 */
import { readFile } from "node:fs/promises";
import { prisma } from "@/lib/db";
import { blobPath } from "@/lib/files";
import { profileTableFile } from "@/lib/data/profile";
import { publicProfile, type DirectUploadProfile } from "@/lib/uploads/session";

export type ProfileSource = "cache" | "computed" | "unavailable";

export type CachedProfile = {
  profile: DirectUploadProfile | null;
  source: ProfileSource;
};

const TABULAR = /\.(tsv|csv|txt)$/i;

/** Profiles a row's stored bytes without ever writing to the file. */
export async function computeProjectFileProfile(file: { name: string }): Promise<DirectUploadProfile | null> {
  if (!TABULAR.test(file.name)) return null;
  try {
    const bytes = await readFile(blobPath(segmentsOf(file)));
    const text = bytes.toString("utf8");
    return publicProfile(profileTableFile({ name: file.name, text }), false);
  } catch {
    return null;
  }
}

function segmentsOf(file: { relPath?: string; name: string }): string[] {
  if (!file.relPath) return [];
  return file.relPath.split(/[\\/]+/).filter(Boolean);
}

/**
 * Resolve the profile for one row, backfilling `profileJson` when it is empty.
 * Returns `source: "unavailable"` instead of throwing — a broken blob must not
 * take down a listing.
 */
export async function profileForProjectFile(file: {
  id: string;
  name: string;
  relPath?: string;
  profileJson?: string | null;
}): Promise<CachedProfile> {
  const cached = parseProfileJson(file.profileJson);
  if (cached) return { profile: cached, source: "cache" };
  // Non-empty but unparsable is a corrupt cache, not a cache miss. Recomputing
  // and backfilling here would race a writer that owns this value, so report it
  // as unavailable and let the caller fall back to its own bounded preview.
  if (isCorruptJson(file.profileJson)) return { profile: null, source: "unavailable" };
  if (!file.relPath) return { profile: null, source: "unavailable" };
  const computed = await computeProjectFileProfile(file);
  if (!computed) return { profile: null, source: "unavailable" };
  // `profileJson: ""` in the WHERE clause makes this a no-op if another reader
  // (or a fresh upload) already filled it in.
  await prisma.projectFile
    .updateMany({
      where: { id: file.id, profileJson: "" },
      data: { profileJson: JSON.stringify(computed) },
    })
    .catch(() => undefined);
  return { profile: computed, source: "computed" };
}

export function parseProfileJson(json: string | null | undefined): DirectUploadProfile | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as DirectUploadProfile;
    // A profile without a name or a row count is a partial write; treat it as
    // missing so the caller recomputes instead of trusting half a record.
    if (!parsed || typeof parsed !== "object" || typeof parsed.name !== "string") return null;
    if (!Number.isFinite(parsed.rows) || !Number.isFinite(parsed.cols)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** True when `profileJson` holds text that is not JSON at all (a corrupt row). */
function isCorruptJson(json: string | null | undefined): boolean {
  if (!json || !json.trim()) return false;
  try {
    JSON.parse(json);
    return false;
  } catch {
    return true;
  }
}
