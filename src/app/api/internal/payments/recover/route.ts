import { NextResponse } from "next/server";
import { authenticatePaymentRecovery, processPaymentRecovery } from "@/lib/payments/recovery-service";
export const runtime = "nodejs";

export async function POST(req: Request) {
  if (!authenticatePaymentRecovery(req.headers.get("authorization"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const length = req.headers.get("content-length");
    if (length && (!/^\d+$/.test(length) || Number(length) > 1024)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    if (!req.body) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    const reader = req.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
    try { while (true) { const item = await reader.read(); if (item.done) break; size += item.value.length; if (size > 1024) { await reader.cancel(); return NextResponse.json({ error: "invalid_request" }, { status: 400 }); } chunks.push(item.value); } }
    finally { reader.releaseLock(); }
    let body: unknown;
    try { body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
    catch { return NextResponse.json({ error: "invalid_request" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).sort().join(",") !== "caseId,operationId") return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    const { caseId, operationId } = body as Record<string, unknown>;
    if (typeof caseId !== "string" || !/^[a-f0-9-]{36}$/.test(caseId) || typeof operationId !== "string" || !/^[A-Za-z0-9._-]{1,180}$/.test(operationId)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    const result = await processPaymentRecovery(caseId, operationId);
    return NextResponse.json(result);
  } catch { return NextResponse.json({ error: "payment_recovery_unavailable" }, { status: 503 }); }
}
