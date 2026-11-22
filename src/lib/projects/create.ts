import { prisma } from "@/lib/db";

/** Project names are trimmed, then must land in 1..64 characters. */
export const PROJECT_NAME_MAX = 64;

export type CreateProjectInput = {
  userId: string;
  name: string;
  description?: string;
};

export type CreateProjectResult =
  | { ok: true; id: string; name: string; description: string }
  | { ok: false; reason: "empty" | "too_long" | "duplicate" };

/** Duplicate detection is case- and whitespace-insensitive (" Alpha " === "alpha"). */
function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Create a project for one user.
 *
 * The name is trimmed before validation so a body of spaces is `empty`, not a
 * project literally named " ". Duplicates are checked per user: two users may
 * both own "RNA-seq", one user may not.
 */
export async function createProject({
  userId,
  name,
  description = "",
}: CreateProjectInput): Promise<CreateProjectResult> {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return { ok: false, reason: "empty" };
  if (trimmed.length > PROJECT_NAME_MAX) return { ok: false, reason: "too_long" };

  const existing = await prisma.project.findMany({
    where: { userId },
    select: { name: true },
  });
  const wanted = normalizeName(trimmed);
  if (existing.some((row) => normalizeName(row.name) === wanted)) {
    return { ok: false, reason: "duplicate" };
  }

  const created = await prisma.project.create({
    data: { userId, name: trimmed, description: description.trim() },
    select: { id: true, name: true, description: true },
  });
  return { ok: true, id: created.id, name: created.name, description: created.description };
}
