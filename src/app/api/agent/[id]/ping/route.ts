import { NextResponse } from "next/server";
import { requireOwnedConversation } from "../../sessions/_lib/guard";
import { prismaSessionStateStore } from "../../sessions/_lib/session-state";

/**
 * `POST /api/agent/[id]/ping` —— 会话心跳。
 *
 * 上游这个端点用于「用户还在看这个任务」的在线信号（前端定时打点，服务端据此
 * 抑制重复通知、决定是否保活）。我方没有通知抑制链路，所以这里只做**记录**：
 * 写 `AgentSessionState.pingedAt`，响应回显服务端时间，让前端能校时钟偏差。
 *
 * 语义上必须幂等且廉价：被打点打到就写一行 upsert，不产生 run、不触发计费。
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const state = await prismaSessionStateStore().patch(id, { pinged: true });
  return NextResponse.json({ sessionId: id, pingedAt: state.pingedAt, serverTime: new Date().toISOString() });
}
