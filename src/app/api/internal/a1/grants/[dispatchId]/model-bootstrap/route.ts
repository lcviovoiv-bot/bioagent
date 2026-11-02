import { handleRuntimeGrantRequest } from "@/lib/agent/runtime/a1-grant-service";
export const runtime = "nodejs";
export async function POST(request: Request, context: { params: Promise<{ dispatchId: string }> }) {
 return handleRuntimeGrantRequest(request, (await context.params).dispatchId, "model-bootstrap");
}
