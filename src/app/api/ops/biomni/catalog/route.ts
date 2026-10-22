import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { getBioAgentAdminCatalog } from "@/lib/ops/biomni/catalog";

export async function GET(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  return NextResponse.json({
    modules: getBioAgentAdminCatalog(),
    evidence: { referencePageEntrances: 28, archivedCapabilities: 84, validatedExecutors: null },
    statusDefinitions: {
      implemented: "本地具有可运行UI/API并有真实数据或受控操作",
      partial: "有可复用的数据/服务，但未具备该入口的完整合同",
      planned: "职责或数据合同未完成",
      blocked: "缺少必要持久化/执行数据，当前不可安全实现",
    },
    admin: gate.admin.username,
  });
}
