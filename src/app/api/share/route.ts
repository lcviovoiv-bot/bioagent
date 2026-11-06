import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";

function publicOrigin(req: Request): string {
  const configured = process.env.BIOGENIUS_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim();
  if (host) {
    const proto = (req.headers.get("x-forwarded-proto") || "https").split(",")[0].trim();
    return proto + "://" + host;
  }
  return new URL(req.url).origin;
}

async function ownedConversation(userId: string, conversationId: string) {
  return prisma.conversation.findFirst({ where: { id: conversationId, userId }, select: { id: true, title: true } });
}

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const conversationId = new URL(req.url).searchParams.get("conversationId") || "";
  if (!conversationId) return NextResponse.json({ error: "conversation_required" }, { status: 400 });
  if (!(await ownedConversation(userId, conversationId))) {
    return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });
  }
  const links = await prisma.shareLink.findMany({
    where: { conversationId, userId, revokedAt: null },
    orderBy: { createdAt: "desc" },
    select: { token: true, access: true, includeFiles: true, createdAt: true },
  });
  const origin = publicOrigin(req);
  return NextResponse.json({
    links: links.map((link) => ({
      token: link.token,
      url: origin + "/share/" + link.token,
      access: link.access,
      includeFiles: link.includeFiles,
      createdAt: link.createdAt,
    })),
  });
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const body = (await req.json().catch(() => ({}))) as { conversationId?: unknown; access?: unknown; includeFiles?: unknown };
  const conversationId = typeof body.conversationId === "string" ? body.conversationId : "";
  const access = body.access === "invited" ? "invited" : "anyone";
  const includeFiles = body.includeFiles === true;
  if (!conversationId) return NextResponse.json({ error: "conversation_required" }, { status: 400 });
  if (!(await ownedConversation(userId, conversationId))) {
    return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });
  }
  const token = randomBytes(24).toString("base64url");
  const link = await prisma.shareLink.create({
    data: { token, conversationId, userId, access, includeFiles },
    select: { token: true, access: true, includeFiles: true, createdAt: true },
  });
  return NextResponse.json({
    link: {
      token: link.token,
      url: publicOrigin(req) + "/share/" + link.token,
      access: link.access,
      includeFiles: link.includeFiles,
      createdAt: link.createdAt,
    },
  });
}

export async function DELETE(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const token = new URL(req.url).searchParams.get("token") || "";
  if (!token) return NextResponse.json({ error: "token_required" }, { status: 400 });
  const updated = await prisma.shareLink.updateMany({
    where: { token, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (!updated.count) return NextResponse.json({ error: "share_not_found" }, { status: 404 });
  return NextResponse.json({ revoked: true });
}
