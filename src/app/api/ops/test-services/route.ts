import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { allFields, loadIntakeSchemas } from "@/lib/intake/schema";
import { yuanLabel } from "@/lib/format";

export const dynamic = "force-dynamic";

/** Analysis-test projects for ops 数据库 second-level chips. */
export async function GET() {
  try {
    const [services, schemas] = await Promise.all([
      prisma.testService.findMany({ orderBy: { name: "asc" } }),
      Promise.resolve(loadIntakeSchemas(true)),
    ]);

    const byService = new Map(schemas.map((s) => [s.testServiceId, s]));
    const byCode = new Map(schemas.map((s) => [s.testCode.toLowerCase(), s]));

    const projects = services.map((t) => {
      const schema = byService.get(t.id) || byCode.get(t.code.toLowerCase()) || null;
      const shortLabel =
        /SEM|扫描电镜/i.test(`${t.name} ${t.code}`)
          ? "SEM"
          : /重金属|水质/i.test(t.name)
            ? "水质重金属"
            : /ICP/i.test(t.name)
              ? "ICP-MS"
              : /HPLC/i.test(t.name)
                ? "HPLC"
                : /GC-?MS|农药/i.test(t.name)
                  ? "农药残留"
                  : /微生物/i.test(t.name)
                    ? "微生物"
                    : /蛋白/i.test(t.name)
                      ? "蛋白质"
                      : /内毒素/i.test(t.name)
                        ? "内毒素"
                        : t.name.slice(0, 12);

      const fields = schema ? allFields(schema) : [];

      return {
        id: t.id,
        code: t.code,
        name: t.name,
        shortLabel,
        method: t.method,
        sampleReq: t.sampleReq,
        turnaroundDays: t.turnaroundDays,
        reportType: t.reportType,
        price: yuanLabel(t.priceFen),
        priceFen: t.priceFen,
        description: t.description,
        intakeSchemaId: schema?.id ?? null,
        intakeTitle: schema?.title ?? null,
        aliases: schema?.aliases ?? [],
        sectionCount: schema?.sections.length ?? 0,
        fieldCount: fields.length,
      };
    });

    return NextResponse.json({ projects });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "load failed", projects: [] },
      { status: 500 },
    );
  }
}
