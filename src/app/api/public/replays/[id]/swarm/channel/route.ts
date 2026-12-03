/**
 * `GET /api/public/replays/[id]/swarm/channel` —— 匿名回放：终态 swarm 的任务通道
 * （对齐 INV-02 §1 E1-3 的 `GET /v2/public/replays/{id}/swarm/channel`）。
 *
 * 与 `.../tree` 同一条授权链（`authorizeReplay`）与同一条终态约束；差别只在形状：
 * 回放页给的是**最后一页**事件，`tree_monitor` 一律 false、`monitors` 一律空
 * （`projectReplayChannel` 的注释写了理由：终态通道不再变化，分享页不该轮询）。
 *
 * `?before=` 仍接受（历史翻页），但 `next_before` 被投影函数清空——回放是一次性
 * 快照，把游标交出去只会诱导客户端开始轮询一个永不变化的端点。
 */
import { NextResponse } from "next/server";
import { authorizeReplay } from "@/lib/shares/session-replay";
import { SettingsHttpError, settingsError } from "@/lib/settings/http";
import { createPrismaSwarmReadStore, loadRunForSession, loadTaskChannel } from "@/lib/agent/swarm/read-store";
import { projectReplayChannel, replayIsTerminal } from "@/lib/agent/swarm/reads";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const CURSOR = /^[0-9]{1,16}\|[A-Za-z0-9_-]{1,64}$/;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });

  try {
    const { task } = await authorizeReplay(req, id);
    const store = createPrismaSwarmReadStore(prisma);
    const run = await loadRunForSession(store, task.userId, task.id);
    if (!replayIsTerminal(run)) return NextResponse.json({ error: "not_found" }, { status: 404, headers });

    const beforeRaw = new URL(req.url).searchParams.get("before");
    const before = beforeRaw && CURSOR.test(beforeRaw) ? beforeRaw : null;
    const page = await loadTaskChannel(store, task.userId, task.id, { before });
    if (!page) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
    return NextResponse.json(projectReplayChannel(page), { headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) return settingsError(error);
    console.error("swarm_replay_channel_failed", { error: String(error).slice(0, 200) });
    return NextResponse.json({ error: "replay_unavailable" }, { status: 503, headers });
  }
}
