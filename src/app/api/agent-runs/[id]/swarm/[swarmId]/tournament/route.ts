import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { swarmDisabledResponse, swarmGateAllows } from "@/lib/agent/swarm/gate";
import { eloAvailable, ledgerSummary, tally } from "@/lib/agent/swarm/tournament";
import { runTournamentPass } from "@/lib/agent/swarm/tournament-run";
import { createPrismaTournamentStore } from "@/lib/agent/swarm/tournament-store";
import { swarmRunnerFromEnv } from "@/lib/agent/swarm/runner";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function fail(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers });
}

/**
 * `GET /api/agent-runs/[id]/swarm/[swarmId]/tournament`
 *
 * 返回提案、比较账本、排名与两份统计。没跑过时回空数组而不是 404：
 * 「还没比过」和「没有这个 swarm」是两件事，前者是正常状态。
 *
 * 响应里没有 `elo` 字段，`eloAvailable` 单独给出；界面只有在它为 true 时才允许
 * 把这一栏叫 Elo，否则只能显示「未比较」。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; swarmId: string }> }) {
  const { id, swarmId } = await ctx.params;
  if (!ID.test(id) || !ID.test(swarmId)) return fail({ error: "invalid_id" }, 400);
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }

  const swarm = await prisma.swarmRun.findFirst({ where: { id: swarmId, parentRunId: id, userId }, select: { id: true } });
  if (!swarm) return fail({ error: "not_found" }, 404);

  const store = createPrismaTournamentStore(prisma);
  const [ideas, comparisons] = await Promise.all([store.listIdeas(swarmId), store.listComparisons(swarmId)]);
  return NextResponse.json(
    {
      ideas,
      comparisons,
      tally: tally(comparisons),
      ledger: ledgerSummary(comparisons),
      eloAvailable: eloAvailable(comparisons),
      notExperimentallyValidated: true,
    },
    { headers },
  );
}

/**
 * `POST /api/agent-runs/[id]/swarm/[swarmId]/tournament`
 *
 * 跑一遍锦标赛 pass。请求体可带 `proposals`（本轮新提案）、`round`、`maxCalls`。
 * 不带 proposals 时对库里已有提案做批评、修订与比较，因此重跑是安全的：
 * 比较按 `(swarmRunId,aId,bId)` 幂等，不会把同一对写两行。
 *
 * 执行器未配置时 503 fail-closed —— 批评和裁决都是真实花费，没有执行器就一个
 * 字也不写。归属不符 404，不泄漏 id 空间。
 *
 * **开关闸在 503 之前**：这一步会调模型花钱，所以它和 pump 一样属于写路径；
 * 关闭时必须先说 403，而不是先告诉调用方「执行器没配」。这道闸是 S6 之后补的——
 * S6 落地时只看到 plan/approve/pump/steer 四条路由，本路由是同批的 S5 在
 * 另一个工作树里新建的。GET 仍然放行：它只是把账本读出来，不产生新花费。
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
    if (!swarmGateAllows(req)) return swarmDisabledResponse();
    const swarm = await prisma.swarmRun.findFirst({ where: { id: swarmId, parentRunId: id, userId }, select: { id: true } });
    if (!swarm) return fail({ error: "not_found" }, 404);

    const runner = swarmRunnerFromEnv();
    if (!runner) return fail({ error: "runner_unavailable" }, 503);

    const body = await readJsonObject(req, 64 * 1024);
    const rawCalls = body.maxCalls === undefined ? undefined : Number(body.maxCalls);
    const maxCalls = rawCalls === undefined || !Number.isFinite(rawCalls) ? undefined : Math.floor(rawCalls);
    const rawRound = body.round === undefined ? undefined : Number(body.round);
    const round = rawRound === undefined || !Number.isFinite(rawRound) || rawRound < 1 ? undefined : Math.floor(rawRound);

    const proposals = readProposals(body.proposals);
    if (proposals === "invalid") return fail({ error: "invalid_proposals" }, 400);

    const result = await runTournamentPass(
      { store: createPrismaTournamentStore(), runner, maxCalls },
      { swarmId, userId, proposals, round },
    );
    if (!result.ok) {
      return fail(result.detail === undefined ? { error: result.code } : { error: result.code, detail: result.detail }, result.status);
    }
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) return fail({ error: error.code }, error.status);
    return fail({ error: "tournament_unavailable" }, 503);
  }
}

function readProposals(input: unknown): { text: string; proposerMemberId: string | null }[] | "invalid" {
  if (input === undefined) return [];
  if (!Array.isArray(input)) return "invalid";
  const out: { text: string; proposerMemberId: string | null }[] = [];
  for (const item of input) {
    // 只接受 "..." 或 {"text":"..."} 两种形状；别的一律 400，不做尽力而为的猜测。
    if (typeof item === "string") {
      if (!item.trim()) return "invalid";
      out.push({ text: item, proposerMemberId: null });
      continue;
    }
    if (!item || typeof item !== "object" || Array.isArray(item)) return "invalid";
    const record = item as Record<string, unknown>;
    if (typeof record.text !== "string" || !record.text.trim()) return "invalid";
    const proposer = record.proposerMemberId;
    if (proposer !== undefined && proposer !== null && typeof proposer !== "string") return "invalid";
    out.push({ text: record.text, proposerMemberId: (proposer as string | null | undefined) ?? null });
  }
  return out;
}
