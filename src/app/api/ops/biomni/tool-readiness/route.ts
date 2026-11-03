import { handleToolReadiness } from "@/lib/ops/biomni/tool-readiness-handler";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return handleToolReadiness(req);
}
