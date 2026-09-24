import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const rawLimit = url.searchParams.get("limit") || "50";
  const rawOffset = url.searchParams.get("offset") || "0";
  const parsedLimit = Number(rawLimit);
  const parsedOffset = Number(rawOffset);
  if (
    !Number.isInteger(parsedLimit) ||
    !Number.isInteger(parsedOffset) ||
    parsedLimit < 1 ||
    parsedOffset < 0
  ) {
    return NextResponse.json({ error: "invalid pagination" }, { status: 400 });
  }
  const limit = Math.min(100, parsedLimit);
  const offset = parsedOffset;
  const job = await prisma.job.findFirst({ where: { id, userId }, select: { id: true } });
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  const [entries, total] = await Promise.all([
    prisma.executionLedger.findMany({
    where: { jobId: id },
    orderBy: { createdAt: "asc" },
      skip: offset,
      take: limit,
    }),
    prisma.executionLedger.count({ where: { jobId: id } }),
  ]);
  return NextResponse.json({
    jobId: id,
    pagination: { limit, offset, total, hasMore: offset + entries.length < total },
    entries: entries.map((entry) => ({
      ...entry,
      inputManifestJson: undefined,
      outputManifestJson: undefined,
      inputManifest: redactManifest(safeJson(entry.inputManifestJson)),
      outputManifest: redactManifest(safeJson(entry.outputManifestJson)),
    })),
  });
}

/**
 * Terminal ledger rows persist delivery facts *and* the internal cost breakdown
 * in one JSON blob. This is the user-facing job view, so expose only the
 * delivery subset; billing stays readable through the ops-backed
 * /api/ops/ledgers surface, which applies its own admin authorization.
 */
const USER_VISIBLE_MANIFEST_KEYS = ["manifest", "resources", "checkReport", "placement"] as const;

function redactManifest(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const source = value as Record<string, unknown>;
  const redacted: Record<string, unknown> = {};
  for (const key of USER_VISIBLE_MANIFEST_KEYS) {
    if (key in source) redacted[key] = source[key];
  }
  // Preserve whatever safeJson() produced for unparseable payloads.
  if ("raw" in source) redacted.raw = source.raw;
  return redacted;
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return { raw: value };
  }
}
