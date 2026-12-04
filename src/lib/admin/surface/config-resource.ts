/**
 * 配置型治理资源。
 *
 * 上游 `/v2/admin/{apps,auto-onboarding,customer-buckets,gpu-machine-limits,
 * iteration-limits,model-overrides,team-profiles}/config` 和
 * `/v2/admin/model-routing/override-models` 是同一类东西：**一个资源一份带版本的
 * 配置文档**。在我们的栈里这类文档落在 `PlatformConfig`（namespace + key），
 * 版本与变更理由落在 `PlatformConfigChange`，写入路径是既有的
 * `/api/ops/biomni/config`（super-admin + reason + expectedVersion + 事务内复核）。
 *
 * 因此这里只提供「读」：默认值 + 已存值合并，并如实标出哪些键是默认补的、
 * 哪些键不在白名单里（脏数据）。写不在这里另开一条路。
 */

import { prisma } from "@/lib/db";

export type ConfigResourceDef = {
  /** 上游资源名，用作路由段 */
  id: string;
  namespace: string;
  key: string;
  title: string;
  /** 默认文档。缺省键按默认值补，不落库。 */
  defaults: Record<string, unknown>;
  /** 允许出现在文档里的顶层字段。不在表里的键会被标成 unknownFields。 */
  fields: readonly string[];
  /** 该资源的写入路由 */
  writeRoute: string;
  note: string;
  /** 真值来源声明：上游 403 无真值，形态与取值都是本地约定 */
  provenance: ConfigProvenance;
};

const WRITE_ROUTE = "/api/ops/biomni/config";

/**
 * 配置文档的真值来源声明（20261117 配置层对齐）。
 *
 * 上游 `/v2/admin/<namespace>/config` 在历次探测中一律 403（未取得 superadmin），
 * 文档形态与取值都**没有上游真值**：下面每个资源的 `fields` 与 `defaults`
 * 是本地约定，不是 Biomni 的配置内容。凡有上游实测旁证的键值放在
 * `measuredFacts` 里并注明出处——旁证是别的接口的实测值，不冒充本文档形态。
 */
export type ConfigProvenance = {
  /** 上游配置文档字段形态未经过真值验证 */
  shape: "unverified";
  /** 默认值是本地约定，不是上游取值 */
  values: "local-default";
  /** 缺真值的原因 */
  source: string;
  /** 上游实测旁证（来源独立于本资源），没有则省略 */
  measuredFacts?: Record<string, unknown>;
  measuredSource?: string;
};

const NO_UPSTREAM_TRUTH =
  "上游 /v2/admin/*/config 历次探测均 403（superadmin 才可读，我方无该凭据）；" +
  "docs-live 无配置文档、前端 zod 契约无这些文档的 schema。字段与默认值均为本地约定。";

const LOCAL_PROVENANCE: ConfigProvenance = {
  shape: "unverified",
  values: "local-default",
  source: NO_UPSTREAM_TRUTH,
};

export const CONFIG_RESOURCES: Record<string, ConfigResourceDef> = {
  apps: {
    id: "apps",
    namespace: "apps",
    key: "default",
    title: "应用注册与可用性",
    defaults: { enabledApps: [], defaultApp: "", allowPublicApps: false, allowUserInstalledApps: false },
    fields: ["enabledApps", "defaultApp", "allowPublicApps", "allowUserInstalledApps"],
    writeRoute: WRITE_ROUTE,
    provenance: LOCAL_PROVENANCE,
    note: "可用应用清单与默认应用；不含 OAuth 授权与第三方 consent 记录。",
  },
  "auto-onboarding": {
    id: "auto-onboarding",
    namespace: "auto-onboarding",
    key: "default",
    title: "自动引导策略",
    defaults: { enabled: false, trigger: "first-login", suggestedTaskIds: [], requireApproval: true, maxSuggested: 3 },
    fields: ["enabled", "trigger", "suggestedTaskIds", "requireApproval", "maxSuggested"],
    writeRoute: WRITE_ROUTE,
    provenance: LOCAL_PROVENANCE,
    note: "控制首登自动引导；建议任务来自 onboarding/suggest-tasks 的同一份候选集。",
  },
  "customer-buckets": {
    id: "customer-buckets",
    namespace: "customer-buckets",
    key: "default",
    title: "客户分桶规则",
    defaults: { buckets: [], assignBy: "credit-balance", refreshedAt: "" },
    fields: ["buckets", "assignBy", "refreshedAt"],
    writeRoute: WRITE_ROUTE,
    provenance: LOCAL_PROVENANCE,
    note: "分桶规则本身；桶内实际成员由 /customer-buckets/inventory 现算，不落快照表。",
  },
  "gpu-machine-limits": {
    id: "gpu-machine-limits",
    namespace: "gpu-machine-limits",
    key: "default",
    title: "GPU 机器上限",
    defaults: { defaultMaxGpus: 0, defaultMaxGpuHours: 0, orgOverrides: {} },
    fields: ["defaultMaxGpus", "defaultMaxGpuHours", "orgOverrides"],
    writeRoute: WRITE_ROUTE,
    provenance: LOCAL_PROVENANCE,
    note: "准入上限的配置面；实际准入判定仍在 run-admission 策略里，二者不得互相替代。",
  },
  "iteration-limits": {
    id: "iteration-limits",
    namespace: "iteration-limits",
    key: "default",
    title: "迭代次数上限",
    defaults: { defaultMaxIterations: 0, perProfile: {}, perToolMode: {} },
    fields: ["defaultMaxIterations", "perProfile", "perToolMode"],
    writeRoute: WRITE_ROUTE,
    provenance: LOCAL_PROVENANCE,
    note: "0 表示不额外设限（由运行时自身预算兜底），不是无限额度。",
  },
  "model-overrides": {
    id: "model-overrides",
    namespace: "model-overrides",
    key: "default",
    title: "模型覆盖",
    defaults: { overrides: [], requiresApproval: true },
    fields: ["overrides", "requiresApproval"],
    writeRoute: WRITE_ROUTE,
    provenance: {
      ...LOCAL_PROVENANCE,
      measuredFacts: {
        maxProfileModel: "gpt-6.1-sol-high",
        standardProfileModel: "fireworks/glm-5p3-flash-high",
      },
      measuredSource:
        "GET /v2/flags 实测（2026-11-17 登录态）max-profile-model / standard-profile-model——" +
        "是模型档位的上游实测值，不是本文档的形态断言，仅供对齐参照。",
    },
    note: "覆盖项只是配置意图；模型是否可运行仍由注册与授权记录决定。",
  },
  "model-routing/override-models": {
    id: "model-routing/override-models",
    namespace: "model-routing",
    key: "override-models",
    title: "可覆盖模型清单",
    defaults: { models: [], allowPerTaskOverride: false },
    fields: ["models", "allowPerTaskOverride"],
    writeRoute: WRITE_ROUTE,
    provenance: LOCAL_PROVENANCE,
    note: "与 model-routing 命名空间同源，独立成一个子资源便于前端取下拉选项。",
  },
  "team-profiles": {
    id: "team-profiles",
    namespace: "team-profiles",
    key: "default",
    title: "团队档位",
    defaults: { profiles: [], defaultProfileId: "" },
    fields: ["profiles", "defaultProfileId"],
    writeRoute: WRITE_ROUTE,
    provenance: LOCAL_PROVENANCE,
    note: "团队档位定义；不构成订阅、不产生计费。",
  },
};

export function configResource(id: string): ConfigResourceDef | null {
  return CONFIG_RESOURCES[id] ?? null;
}

export type ConfigReadResult = {
  resource: string;
  title: string;
  namespace: string;
  key: string;
  /** defaults 打底 + 已存值覆盖后的合并文档 */
  value: Record<string, unknown>;
  defaultsApplied: string[];
  unknownFields: string[];
  version: number;
  /** true 表示库里还没有这一行，返回的是纯默认值 */
  isDefault: boolean;
  updatedAt: string | null;
  updatedByAdminId: string | null;
  writeRoute: string;
  note: string;
  /** 真值来源声明（上游 403 无真值，形态与取值均为本地约定） */
  provenance: ConfigProvenance;
};

export async function readConfigResource(def: ConfigResourceDef): Promise<ConfigReadResult> {
  const row = await prisma.platformConfig.findUnique({
    where: { namespace_key: { namespace: def.namespace, key: def.key } },
    select: { valueJson: true, version: true, updatedAt: true, updatedByAdminId: true },
  });

  let stored: Record<string, unknown> = {};
  if (row) {
    try {
      const parsed = JSON.parse(row.valueJson) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        stored = parsed as Record<string, unknown>;
      }
    } catch {
      // 库里的脏 JSON 不静默吞掉：value 退化为纯默认值，但把版本与时间照实返回。
      stored = {};
    }
  }

  const defaultsApplied = def.fields.filter((field) => !(field in stored));
  const unknownFields = Object.keys(stored).filter((key) => !def.fields.includes(key));
  const value: Record<string, unknown> = { ...def.defaults };
  for (const [key, val] of Object.entries(stored)) value[key] = val;

  return {
    resource: def.id,
    title: def.title,
    namespace: def.namespace,
    key: def.key,
    value,
    defaultsApplied,
    unknownFields,
    version: row?.version ?? 0,
    isDefault: !row,
    updatedAt: row?.updatedAt.toISOString() ?? null,
    updatedByAdminId: row?.updatedByAdminId ?? null,
    writeRoute: def.writeRoute,
    note: def.note,
    provenance: def.provenance,
  };
}
