import { runStatusAction } from "@/lib/skills/know-how-http";

type Params = { params: Promise<{ id: string }> };

/** POST /api/know-how/skills/[id]/request-publication —— 申请发布：private → pending_publication；重复申请为幂等（changed=false）。 */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  return runStatusAction(req, id, "request_publication");
}
