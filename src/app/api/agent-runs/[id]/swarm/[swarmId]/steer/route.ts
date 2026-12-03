import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { swarmDisabledResponse, swarmGateAllows } from "@/lib/agent/swarm/gate";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * 方向纠偏（steering）的字数上限。
 *
 * 选择「超限返回 400」而不是静默截断：一条被切断的方向可能正好丢掉「不要做 X」里的
 * 否定词，而用户看不到被截掉的部分。400 让前端把原文留在输入框里，能改完再发。
 */
const MAX_STEER_CHARS = 2000;

/** steering 只允许落在还会开新一轮的状态上；其它状态写进去永远不会被读取。 */
const STEERABLE_STATUSES: ReadonlySet<string> = new Set(["running", "paused"]);

function fail(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers });
}

/**
 * `POST /api/agent-runs/[id]/swarm/[swarmId]/steer`
 *
 * 写入一条方向消息，锁定到**下一轮**（`appliedRound = round + 1`）。
 * 不打断当前轮：正在跑的成员中途换方向，结果就不可归因了（合同 §四）。
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; swarmId: string }> }) {
  const { id, swarmId } = await ctx.params;
  if (!ID.test(id) || !ID.test(swarmId)) return fail({ error: "invalid_id" }, 400);
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    // steering 是写路径；开关关闭时与 pump 一样直接拒绝。
    if (!swarmGateAllows(req)) return swarmDisabledResponse();

    const swarm = await prisma.swarmRun.findFirst({
      where: { id: swarmId, parentRunId: id, userId },
      select: { id: true, status: true, round: true },
    });
    if (!swarm) return fail({ error: "not_found" }, 404);
    if (!STEERABLE_STATUSES.has(swarm.status)) {
      return fail({ error: "swarm_not_running", detail: swarm.status }, 409);
    }

    const body = await readJsonObject(req, 8192);
    const raw = typeof body.text === "string" ? body.text : "";
    const text = raw.trim();
    if (!text) return fail({ error: "steer_empty" }, 400);
    if (text.length > MAX_STEER_CHARS) {
      return fail({ error: "steer_too_long", detail: `max ${MAX_STEER_CHARS}` }, 400);
    }

    const steer = await prisma.swarmSteer.create({
      data: { swarmRunId: swarmId, userId, text, appliedRound: swarm.round + 1 },
    });

    return NextResponse.json(
      {
        steer: {
          id: steer.id,
          text: steer.text,
          appliedRound: steer.appliedRound,
          createdAt: steer.createdAt.toISOString(),
        },
      },
      { status: 201, headers },
    );
  } catch (error) {
    if (error instanceof SettingsHttpError) return fail({ error: error.code }, error.status);
    return fail({ error: "swarm_unavailable" }, 503);
  }
}
