import { NextResponse } from "next/server";
import type { PrismaClient } from "@prisma/client";
import { requireSuperAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { biomniToolNames } from "@/lib/agent/biomni/registry";
import {
  TOOL_READINESS_STATES,
  computeToolReadiness,
  filterAndPage,
  probeNativeImplementations,
} from "@/lib/agent/biomni/tool-readiness";

export const dynamic = "force-dynamic";

/** Parse a non-negative, bounded integer; `null` means malformed/out of range. */
function boundedInteger(raw: string | null, fallback: number, min: number, max: number): number | null {
  if (raw === null || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

/** Reject out-of-bounds / control-char text instead of silently truncating it. */
function boundedText(raw: string | null, max: number): string | null {
  if (raw === null) return "";
  const value = raw.trim();
  if (value.length > max) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

/**
 * Read-only, platform-super-admin projection of BioAgent tool readiness.
 *
 * Query params (all bounded, malformed values return 400 not 500):
 *   limit   1..200 (default 50)
 *   offset  0..100000 (default 0)
 *   q       literal substring search over name/module, <=120 chars
 *   status  one of `TOOL_READINESS_STATES`
 *
 * Response items are strictly whitelisted: name / module / kind / status /
 * summary / needs / pipelineId. Raw prompt/params, result bodies, error codes,
 * run/call ids, paths, URIs, hashes and secrets are never selected or returned.
 */
export async function GET(req: Request): Promise<NextResponse> {
  return handleToolReadiness(req, prisma);
}

/**
 * Testable core. `db` is injectable so the 503 path can be exercised with a
 * failing database without mutating shared state.
 */
export async function handleToolReadiness(
  req: Request,
  db: PrismaClient = prisma,
): Promise<NextResponse> {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const limit = boundedInteger(url.searchParams.get("limit"), 50, 1, 200);
  const offset = boundedInteger(url.searchParams.get("offset"), 0, 0, 100_000);
  if (limit === null || offset === null) {
    return NextResponse.json({ error: "invalid_tool_readiness_paging" }, { status: 400 });
  }

  const q = boundedText(url.searchParams.get("q"), 120);
  const status = boundedText(url.searchParams.get("status"), 40);
  if (q === null || status === null) {
    return NextResponse.json({ error: "invalid_tool_readiness_query" }, { status: 400 });
  }
  if (status && !TOOL_READINESS_STATES.includes(status as (typeof TOOL_READINESS_STATES)[number])) {
    return NextResponse.json({ error: "unsupported_tool_readiness_state" }, { status: 400 });
  }

  try {
    // 1) Native implementation probe — never touches the network.
    const nativeImpl = await probeNativeImplementations();

    // 2) Execution drift projection. Only `toolName` is read and counted; no
    //    argsDigest / resultJson / errorCode / runId / callId is ever selected.
    const groups = await db.agentToolInvocation.groupBy({
      by: ["toolName"],
      _count: { _all: true },
    });
    const registered = new Set(biomniToolNames());
    let unregisteredExecutions = 0;
    for (const group of groups) {
      if (!registered.has(group.toolName)) unregisteredExecutions += group._count._all;
    }

    // 3) Pure projection + bounded filter + pagination.
    const report = computeToolReadiness({ nativeImpl, unregisteredExecutions });
    const page = filterAndPage(report.items, { q, status, limit, offset });

    return NextResponse.json(
      {
        total: page.total,
        offset,
        limit,
        items: page.rows,
        states: TOOL_READINESS_STATES,
        summary: report.summary,
        evidence: report.evidence,
        admin: gate.admin.username,
        generatedAt: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "tool_readiness_unavailable" }, { status: 503 });
  }
}
