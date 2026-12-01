import { GET as listMyInvitations } from "@/app/api/organizations/invitations/route";

export const dynamic = "force-dynamic";

/**
 * `GET /api/users/invitations`
 *
 * Delegates directly to `GET /api/organizations/invitations` (server-side
 * session phone lookup only; never accepts arbitrary phone parameters).
 */
export async function GET(req: Request) {
  return listMyInvitations(req);
}
