import { GET as searchFiles } from "@/app/api/files/search/route";

export const dynamic = "force-dynamic";

/**
 * `GET /api/agent/files/uploads/search`
 *
 * Delegates directly to `GET /api/files/search` (same auth, project scoping,
 * and per-file `resolveProjectFileAccess` checks).
 */
export async function GET(req: Request) {
  return searchFiles(req);
}
