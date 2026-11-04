import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getOpsConversation } from "@/lib/ops/conversations";

export const runtime = "nodejs";

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Full transcript for one conversation, oldest turn first. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const { id } = await ctx.params;
  const conversation = await getOpsConversation(id);
  if (!conversation) {
    return NextResponse.json({ error: "会话不存在" }, { status: 404 });
  }

  // The transcript is customer PII (full message bodies), so every detail read
  // is attributed: who, which conversation, when (OpsAudit.createdAt). The audit
  // is best-effort — an operator still needs the thread if the audit table is
  // unavailable — but a failure is logged loudly rather than being swallowed.
  try {
    await prisma.opsAudit.create({
      data: {
        adminUserId: gate.admin.id,
        action: "ops.conversation.read",
        targetUserId: conversation.user.id,
        note: `conversationId=${conversation.id}; messages=${conversation.messages.length}`,
      },
    });
  } catch (error) {
    console.error("[ops/conversations] audit write failed", {
      conversationId: conversation.id,
      adminId: gate.admin.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return NextResponse.json({
    conversation: {
      id: conversation.id,
      createdAt: conversation.createdAt,
      projectId: conversation.projectId,
      jobId: conversation.jobId,
      context: safeJson(conversation.context),
      user: conversation.user,
      messages: conversation.messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        payload: safeJson(message.payload),
        createdAt: message.createdAt,
      })),
    },
    admin: gate.admin.username,
  });
}
