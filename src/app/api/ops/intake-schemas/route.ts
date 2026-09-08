import { NextResponse } from "next/server";
import { allFields, loadIntakeSchemas } from "@/lib/intake/schema";

export const dynamic = "force-dynamic";

/** Read-only listing of test intake schemas for ops admin. */
export async function GET() {
  try {
    const schemas = loadIntakeSchemas(true).map((s) => ({
      id: s.id,
      title: s.title,
      testCode: s.testCode,
      testServiceId: s.testServiceId,
      subtitle: s.subtitle,
      aliases: s.aliases,
      sectionCount: s.sections.length,
      fieldCount: allFields(s).length,
      requiredCount: allFields(s).filter((f) => f.required).length,
      sections: s.sections.map((sec) => ({
        id: sec.id,
        title: sec.title,
        fieldCount: sec.fields.length,
      })),
    }));
    return NextResponse.json({ schemas });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "load failed", schemas: [] },
      { status: 500 },
    );
  }
}
