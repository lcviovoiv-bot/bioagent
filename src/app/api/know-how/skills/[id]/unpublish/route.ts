import { runStatusAction } from "@/lib/skills/know-how-http";

type Params = { params: Promise<{ id: string }> };

/** POST /api/know-how/skills/[id]/unpublish —— 下架：published → private。上游的 unpublished 中间态收敛进 private。 */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  return runStatusAction(req, id, "unpublish");
}
