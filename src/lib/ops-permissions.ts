/** Shared ops admin permission keys / labels (safe for client + server). */

export const OPS_PERMISSION_KEYS = [
  "overview",
  "orders",
  "users",
  "knowledge",
  "catalog",
  "chem-hazard",
  "discounts",
  "sem",
  "pricing",
  "test-orders",
  "admins",
] as const;

export type OpsPermissionKey = (typeof OPS_PERMISSION_KEYS)[number];

export const OPS_PERMISSION_LABELS: Record<OpsPermissionKey, string> = {
  overview: "概览",
  orders: "订单管理",
  users: "用户管理",
  knowledge: "数据库",
  catalog: "商品目录",
  "chem-hazard": "危化目录",
  discounts: "品牌折扣",
  sem: "检测委托配置",
  pricing: "检测报价",
  "test-orders": "测试清单",
  admins: "管理员账号",
};

/** Section keys assignable to sub-admins (excludes admins — super only). */
export const SUB_ADMIN_PERMISSION_KEYS: OpsPermissionKey[] = OPS_PERMISSION_KEYS.filter(
  (k) => k !== "admins",
);

export type AdminRole = "super" | "sub";

export type PublicAdmin = {
  id: string;
  username: string;
  role: AdminRole;
  permissions: OpsPermissionKey[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

export function parsePermissionsJson(raw: string | null | undefined): OpsPermissionKey[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const allowed = new Set<string>(OPS_PERMISSION_KEYS);
    return parsed.filter((k): k is OpsPermissionKey => typeof k === "string" && allowed.has(k));
  } catch {
    return [];
  }
}

export function serializePermissions(keys: OpsPermissionKey[]): string {
  const unique = [...new Set(keys.filter((k) => k !== "admins"))];
  return JSON.stringify(unique);
}
