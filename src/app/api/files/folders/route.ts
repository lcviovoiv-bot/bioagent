import { POST as createFolder } from "../folder/route";

export const dynamic = "force-dynamic";

/**
 * `POST /api/files/folders` (write-only; GET -> 405).
 *
 * Delegates directly to `POST /api/files/folder`.
 */
export async function POST(req: Request) {
  return createFolder(req);
}
