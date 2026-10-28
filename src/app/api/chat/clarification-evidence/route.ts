import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { readClarificationEvidence } from "@/lib/agent/clarification-evidence";

export const dynamic = "force-dynamic";

/** Historical evidence only. It must never be treated as an approval token. */
export async function GET(request: Request) {
  const userId = await requireLinkedUser(request);
  if (userId instanceof Response) return userId;
  const query = new URL(request.url).searchParams;
  const evidence = await readClarificationEvidence({ userId, conversationId: query.get("conversationId") ?? "", cardId: query.get("cardId") ?? "", submissionId: query.get("submissionId") ?? "", canonicalHash: query.get("canonicalHash") ?? "" });
  const headers = { "cache-control": "private, no-store" };
  return evidence ? NextResponse.json(evidence, { headers }) : NextResponse.json({ error: "clarification_evidence_not_found" }, { status: 404, headers });
}
