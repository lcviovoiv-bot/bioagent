import { GET as listAllFiles } from "@/app/api/files/all/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_RECENT_LIMIT = "50";

/**
 * `GET /api/agent/files/recent`
 *
 * Delegates directly to `GET /api/files/all` (same auth, cross-project member
 * scoping, and cursor pagination), defaulting `limit` to 50 when unspecified.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  if (url.searchParams.has("limit")) {
    return listAllFiles(req);
  }
  url.searchParams.set("limit", DEFAULT_RECENT_LIMIT);
  return listAllFiles(new Request(url.toString(), { method: "GET", headers: req.headers }));
}
