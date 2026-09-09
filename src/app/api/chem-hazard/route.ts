import { NextResponse } from "next/server";
import { chemInventoryStats, lookupChemHazard } from "@/lib/chem-hazard";
import { prisma } from "@/lib/db";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const cas = url.searchParams.get("cas") || "";
  const name = url.searchParams.get("name") || url.searchParams.get("q") || "";
  const listCode = url.searchParams.get("listCode") || "";
  const stats = url.searchParams.get("stats") === "1";
  const browse = url.searchParams.get("browse") === "1";

  if (stats) {
    return NextResponse.json(await chemInventoryStats());
  }

  if (browse) {
    const page = Math.max(1, Number(url.searchParams.get("page") || 1));
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 40)));
    const q = (url.searchParams.get("q") || "").trim();
    const where = {
      ...(listCode ? { listCode } : {}),
      ...(q
        ? {
            OR: [
              { nameZh: { contains: q } },
              { casNormalized: { contains: q } },
              { casRaw: { contains: q } },
              { nameAliases: { contains: q } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      prisma.chemInventoryEntry.count({ where }),
      prisma.chemInventoryEntry.findMany({
        where,
        orderBy: [{ listCode: "asc" }, { nameZh: "asc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return NextResponse.json({
      total,
      page,
      limit,
      pageCount: Math.max(1, Math.ceil(total / limit)),
      listCode: listCode || null,
      q,
      entries: rows.map((r) => ({
        id: r.id,
        listCode: r.listCode,
        casNormalized: r.casNormalized,
        casRaw: r.casRaw,
        nameZh: r.nameZh,
        nameAliases: safeArr(r.nameAliases),
        category: r.category,
        hazardClass: r.hazardClass,
        controlLevel: r.controlLevel,
        version: r.version,
        remark: r.remark,
      })),
    });
  }

  if (!cas && !name) {
    return NextResponse.json(
      { error: "请提供 cas 或 name 参数；或使用 ?stats=1 / ?browse=1" },
      { status: 400 },
    );
  }

  const result = await lookupChemHazard({ cas, name });
  return NextResponse.json(result);
}

function safeArr(raw: string): string[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}
