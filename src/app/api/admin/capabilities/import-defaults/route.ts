import { NextResponse } from "next/server";
import { adminRead, adminWrite, adminWriteError, inAdminWriteTx } from "@/lib/admin/surface/gate";
import { applyCapabilityDefaults, buildCapabilityDefaults, readCapabilityOverrides } from "@/lib/admin/surface/capabilities";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/admin/capabilities/import-defaults` —— 对应上游同名端点。
 *
 * GET 是**干跑**：用本地技能索引的匹配结果算出默认开关，并告诉你哪些键会变。
 * POST 才真正写入 `PlatformConfig(capabilities)`，每个键一行版本 + 一条变更记录。
 *
 * 语义边界：这里写的只是“能力开关的默认值”，不改任何工具注册、不放宽准入。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.capabilities.import-defaults.preview");
  if (gate instanceof NextResponse) return gate;

  const defaults = buildCapabilityDefaults();
  const overrides = await readCapabilityOverrides();
  const changes = defaults.filter((item) => {
    const prior = overrides.get(item.key);
    return prior?.enabled !== item.value.enabled;
  });

  return NextResponse.json({
    dryRun: true,
    total: defaults.length,
    wouldChange: changes.length,
    changes: changes.slice(0, 200),
    notice: "干跑结果；POST 同路径才写入配置与变更记录。",
  });
}

export async function POST(req: Request) {
  const gate = await adminWrite(req);
  if (gate instanceof NextResponse) return gate;
  try {
    const result = await inAdminWriteTx(gate, "admin.capabilities.import-defaults.apply", async (tx) =>
      applyCapabilityDefaults(tx, gate.credential.adminId));
    return NextResponse.json({ dryRun: false, ...result }, { status: result.written > 0 ? 201 : 200 });
  } catch (error) {
    return adminWriteError(error);
  }
}
