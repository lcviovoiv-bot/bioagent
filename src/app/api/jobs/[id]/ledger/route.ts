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
      inputManifest: safeJson(entry.inputManifestJson),
      outputManifest: safeJson(entry.outputManifestJson),
    })),
  });
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return { raw: value };
  }
}
