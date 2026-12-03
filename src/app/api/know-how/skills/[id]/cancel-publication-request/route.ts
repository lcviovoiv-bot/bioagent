import { runStatusAction } from "@/lib/skills/know-how-http";

type Params = { params: Promise<{ id: string }> };

/** POST /api/know-how/skills/[id]/cancel-publication-request —— 撤销发布申请：pending_publication → private。 */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  return runStatusAction(req, id, "cancel_publication_request");
}
