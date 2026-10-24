import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/auth";
import { createTemplate } from "@/lib/notifications/service";

/**
 * WB3A — notification template registry. Platform super only (no org-admin
 * downgrade, mirroring the rest of the ops console). Read is a plain listing;
 * create refuses duplicate keys with 409 instead of overwriting.
 */
export async function GET(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  const templates = await prisma.notificationTemplate.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
    select: { id: true, key: true, title: true, body: true, enabled: true, createdAt: true, updatedAt: true },
  });
  return NextResponse.json({ templates }, { status: 200 });
}

export async function POST(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  let body: { key?: unknown; title?: unknown; body?: unknown; enabled?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const result = await createTemplate({
    key: typeof body.key === "string" ? body.key : "",
    title: typeof body.title === "string" ? body.title : "",
    body: typeof body.body === "string" ? body.body : "",
    enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
  });
  if ("code" in result && result.code === "invalid") return NextResponse.json({ error: result.message }, { status: 400 });
  if ("code" in result && result.code === "conflict") return NextResponse.json({ error: "template key already exists", existingId: result.existingId }, { status: 409 });
  return NextResponse.json({ id: result.id }, { status: 201 });
}
