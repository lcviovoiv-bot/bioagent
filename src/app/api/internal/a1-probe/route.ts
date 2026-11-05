import { NextResponse } from "next/server";
import { runStrictA1Turn, strictA1WorkerConfig } from "@/lib/agent/biomni/a1-turn";
import { resolveLlmConfig } from "@/lib/agent/llm-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Internal, token-gated probe for the strict A1 bridge. It is not a user route:
 * it exists to verify the provider + worker + sandbox before the feature flag is
 * enabled, and returns 404 when no probe token is configured.
 */
export async function POST(req: Request) {
  const expected = process.env.BIOGENIUS_A1_PROBE_TOKEN?.trim();
  if (!expected || req.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  let body: { query?: string; conversationId?: string } = {};
  try { body = await req.json(); } catch { /* empty */ }
  const query = typeof body.query === "string" ? body.query.trim().slice(0, 500) : "";
  if (!query) return NextResponse.json({ error: "query_required" }, { status: 400 });
  const conversationId = typeof body.conversationId === "string" && body.conversationId
    ? body.conversationId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120)
    : "probe";
  const worker = strictA1WorkerConfig(conversationId, process.env);
  if (!worker) return NextResponse.json({ error: "a1_worker_configuration_unavailable" }, { status: 503 });
  try {
    const result = await runStrictA1Turn({
      query, conversationId, history: [], context: {}, worker, config: resolveLlmConfig(),
    });
    return NextResponse.json({
      reply: result.reply,
      rounds: result.rounds,
      events: result.events,
      thinking: result.thinking,
      totalTokens: result.totalTokens,
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "a1_probe_failed" }, { status: 503 });
  }
}
