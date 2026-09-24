import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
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
