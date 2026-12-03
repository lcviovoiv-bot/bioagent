import { PATCH as renameFolder } from "../../folder/route";

export const dynamic = "force-dynamic";

/**
 * `POST/PATCH /api/files/folders/rename` (write-only; GET -> 405).
 *
 * Delegates directly to `PATCH /api/files/folder`.
 */
export async function POST(req: Request) {
  return renameFolder(req);
}

export async function PATCH(req: Request) {
  return renameFolder(req);
}
