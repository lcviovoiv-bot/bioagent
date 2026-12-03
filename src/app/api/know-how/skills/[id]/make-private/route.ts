import { runStatusAction } from "@/lib/skills/know-how-http";

type Params = { params: Promise<{ id: string }> };

/** POST /api/know-how/skills/[id]/make-private —— 转私有：pending_publication / published → private；已是 private 时幂等。 */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  return runStatusAction(req, id, "make_private");
}
