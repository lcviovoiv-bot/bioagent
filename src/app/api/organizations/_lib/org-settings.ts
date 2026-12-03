/**
 * A08 — 组织设置读写（`GET/PATCH /api/organizations/{id}`）
 *
 * 上游 `PUT /v2/organizations/{id}` 的 body 是 `{settings:{…}}`，字段族见 INV-07 §1.2：
 * `allowed_egress_domains[]`、`allow_all_egress`、`restricted_session_egress_enabled`、
 * `restricted_egress_domains[]`、`only_admins_can_share_projects_with_workspace`。
 * 失败语义：400 "Invalid egress allowlist" / 403 "Admin or owner role required"。
 *
 * 我方把 `settings` 存在 `Organization.settingsJson`。写入是**合并**语义
 * （只覆盖请求里出现的键），并且永远保留非设置类内部键（例如 `member_departments`），
 * 否则改一次设置就会把成员部门清空。
 */

export const ORG_SETTING_KEYS = [
  "allowed_egress_domains",
  "allow_all_egress",
  "restricted_session_egress_enabled",
  "restricted_egress_domains",
  "only_admins_can_share_projects_with_workspace",
] as const;

export type OrgSettingKey = (typeof ORG_SETTING_KEYS)[number];

export type OrgSettings = Partial<Record<OrgSettingKey, string[] | boolean>>;

const MAX_DOMAINS = 100;
const MAX_DOMAIN_LENGTH = 253;

/** 允许的域名形态：精确 host 或 `*.example.com`；拒绝协议、端口、路径、通配中间位。 */
export function isValidEgressDomain(value: string): boolean {
  if (value.length === 0 || value.length > MAX_DOMAIN_LENGTH) return false;
  if (/[\s\u0000-\u001f\u007f]/.test(value)) return false;
  const body = value.startsWith("*.") ? value.slice(2) : value;
  if (body.includes("*")) return false;
  if (body.includes("/") || body.includes(":") || body.includes("@")) return false;
  const labels = body.split(".");
  if (labels.length < 2) return false;
  return labels.every((label) =>
    label.length > 0 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label),
  );
}

export class OrgSettingsError extends Error {
  constructor(public code: string, public status: number) {
    super(code);
    this.name = "OrgSettingsError";
  }
}

function parseDomainList(value: unknown): string[] {
  if (!Array.isArray(value)) throw new OrgSettingsError("invalid_egress_allowlist", 400);
  if (value.length > MAX_DOMAINS) throw new OrgSettingsError("invalid_egress_allowlist", 400);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") throw new OrgSettingsError("invalid_egress_allowlist", 400);
    const domain = entry.trim().toLowerCase();
    if (!isValidEgressDomain(domain)) throw new OrgSettingsError("invalid_egress_allowlist", 400);
    if (seen.has(domain)) continue;
    seen.add(domain);
    out.push(domain);
  }
  return out;
}

/** 严格解析 `{settings:{…}}`：未知键、错类型、非法域名一律 400，不做"尽量接受"。 */
export function parseOrgSettingsPatch(value: unknown): OrgSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new OrgSettingsError("invalid_settings", 400);
  }
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some((key) => key !== "settings")) {
    throw new OrgSettingsError("unexpected_fields", 400);
  }
  const settings = body.settings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new OrgSettingsError("invalid_settings", 400);
  }
  const raw = settings as Record<string, unknown>;
  const parsed: OrgSettings = {};
  for (const [key, setting] of Object.entries(raw)) {
    if (!(ORG_SETTING_KEYS as readonly string[]).includes(key)) {
      throw new OrgSettingsError("unknown_setting", 400);
    }
    switch (key as OrgSettingKey) {
      case "allowed_egress_domains":
      case "restricted_egress_domains":
        parsed[key as OrgSettingKey] = parseDomainList(setting);
        break;
      case "allow_all_egress":
      case "restricted_session_egress_enabled":
      case "only_admins_can_share_projects_with_workspace":
        if (typeof setting !== "boolean") throw new OrgSettingsError("invalid_settings", 400);
        parsed[key as OrgSettingKey] = setting;
        break;
      default:
        throw new OrgSettingsError("unknown_setting", 400);
    }
  }
  if (Object.keys(parsed).length === 0) throw new OrgSettingsError("empty_settings", 400);
  return parsed;
}

/** 合并写：保留内部键（member_departments / archived_*）与未出现的设置键。 */
export function mergeOrgSettings(rawJson: string, patch: Record<string, unknown>): string {
  let current: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) current = parsed as Record<string, unknown>;
  } catch {
    current = {};
  }
  return JSON.stringify({ ...current, ...patch });
}

/** 对外只暴露设置族；`member_departments` 等内部键不外泄。 */
export function publicSettings(rawJson: string): OrgSettings {
  let current: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) current = parsed as Record<string, unknown>;
  } catch {
    current = {};
  }
  const out: OrgSettings = {};
  for (const key of ORG_SETTING_KEYS) {
    const value = current[key];
    if (Array.isArray(value)) out[key] = value.filter((entry): entry is string => typeof entry === "string");
    else if (typeof value === "boolean") out[key] = value;
  }
  return out;
}
