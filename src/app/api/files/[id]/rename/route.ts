import { PATCH as renameFile } from "../route";

export const dynamic = "force-dynamic";

/**
 * `POST/PATCH /api/files/[id]/rename` (write-only; GET -> 405).
 *
 * Delegates directly to `PATCH /api/files/[id]` so auth, same-origin checks,
 * write-role verification, conflict checks, and atomic move live in one place.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return renameFile(req, ctx);
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return renameFile(req, ctx);
}
