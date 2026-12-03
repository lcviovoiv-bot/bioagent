/**
 * `GET /api/public/replays/[id]/swarm/tree` —— 匿名回放：终态 swarm 的会话树
 * （对齐 INV-02 §1 E1-3 的 `GET /v2/public/replays/{id}/swarm/{tree|channel}`）。
 *
 * 授权复用现成的分享链（`authorizeReplay`）：分享对象本身决定"谁能读"，
 * `access === "anyone"` 时无 cookie 即可读。本文件**不新写**一套鉴权——
 * 分享的可见性规则（邀请制 + 组织归属）已经在那个函数里，复制一份就会分叉。
 *
 * 只暴露**终态**：运行中的树每 30s 变一次，而分享页没有轮询语义，只会显示一份
 * 过期快照；更重要的是把别人私有项目的实时进展广播出去。未批准/运行中一律 404
 * （不是 403）：404 不泄露"这条分享到底是不是一个 swarm"。
 *
 * `id` 既可以是 `replay-<something>`（上游的前缀约定），也可以是分享 token；
 * 两者走同一条 `authorizeReplay`（它按 token 查 `ShareLink`）。
 */
import { NextResponse } from "next/server";
import { authorizeReplay } from "@/lib/shares/session-replay";
import { SettingsHttpError, settingsError } from "@/lib/settings/http";
import { createPrismaSwarmReadStore, loadChildTree, loadRunForSession } from "@/lib/agent/swarm/read-store";
import { projectReplayTree, replayIsTerminal } from "@/lib/agent/swarm/reads";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,128}$/;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });

  try {
    const { task } = await authorizeReplay(req, id);
    const store = createPrismaSwarmReadStore(prisma);
    const run = await loadRunForSession(store, task.userId, task.id);
    if (!replayIsTerminal(run)) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
    const tree = await loadChildTree(store, task.userId, task.id);
    if (!tree) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
    return NextResponse.json(projectReplayTree(tree, run), { headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) return settingsError(error);
    console.error("swarm_replay_tree_failed", { error: String(error).slice(0, 200) });
    return NextResponse.json({ error: "replay_unavailable" }, { status: 503, headers });
  }
}
