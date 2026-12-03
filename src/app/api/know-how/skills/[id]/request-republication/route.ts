import { runStatusAction } from "@/lib/skills/know-how-http";

type Params = { params: Promise<{ id: string }> };

/** POST /api/know-how/skills/[id]/request-republication —— 重新申请发布：published → pending_publication（改版后重新过审）。 */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  return runStatusAction(req, id, "request_republication");
}
