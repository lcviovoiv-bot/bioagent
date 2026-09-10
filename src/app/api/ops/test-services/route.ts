import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { allFields, loadIntakeSchemas } from "@/lib/intake/schema";
import { yuanLabel } from "@/lib/format";

export const dynamic = "force-dynamic";

function shortLabelFor(name: string, code: string): string {
  const hay = `${name} ${code}`;
  if (/SEM|扫描电镜/i.test(hay)) return "SEM";
  if (/ICP-OES\/MS|ICP-OES|电感耦合等离子体光谱\/质谱/i.test(hay)) return "ICP-OES/MS";
  if (/重金属|水质/i.test(name)) return "水质重金属";
  if (/ICP/i.test(name)) return "ICP-MS";
  if (/HPLC/i.test(name)) return "HPLC";
  if (/GC-?MS|农药/i.test(name)) return "农药残留";
  if (/微生物/i.test(name)) return "微生物";
  if (/蛋白/i.test(name)) return "蛋白质";
  if (/内毒素/i.test(name)) return "内毒素";
  return name.slice(0, 12);
}

function projectMatchesQuery(
  project: {
    code: string;
    name: string;
    shortLabel: string;
    method: string;
    description: string;
    aliases: string[];
    intakeSchemaId: string | null;
    intakeTitle: string | null;
  },
  q: string,
): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const hay = [
    project.code,
    project.name,
    project.shortLabel,
    project.method,
    project.description,
    project.intakeSchemaId ?? "",
    project.intakeTitle ?? "",
    ...project.aliases,
  ]
    .join("\n")
    .toLowerCase();
  return hay.includes(needle);
}

/** Analysis-test projects for ops 数据库 second-level chips (search-driven). */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const q = url.searchParams.get("q")?.trim() || "";

    const [services, schemas] = await Promise.all([
      prisma.testService.findMany({ orderBy: { name: "asc" } }),
      Promise.resolve(loadIntakeSchemas(true)),
    ]);

    const byService = new Map(schemas.map((s) => [s.testServiceId, s]));
    const byCode = new Map(schemas.map((s) => [s.testCode.toLowerCase(), s]));

    let projects = services.map((t) => {
      const schema = byService.get(t.id) || byCode.get(t.code.toLowerCase()) || null;
      const shortLabel = shortLabelFor(t.name, t.code);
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

    if (q) {
      projects = projects.filter((p) => projectMatchesQuery(p, q));
      // Prefer projects with landed intake schemas when searching analysis tests.
      projects.sort((a, b) => Number(Boolean(b.intakeSchemaId)) - Number(Boolean(a.intakeSchemaId)));
    }

    return NextResponse.json({ projects, q });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "load failed", projects: [] },
      { status: 500 },
    );
  }
}
