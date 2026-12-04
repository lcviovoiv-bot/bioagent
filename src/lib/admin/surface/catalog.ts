/**
 * 上游治理面资源契约（23 条）与用户自助面契约（14 条）。
 *
 * 为什么单独一份而不是塞进 `lib/ops/biomni/catalog.ts`：那份目录描述的是
 * **运营后台 console 的 section 读模型**（28 个页面入口，状态讲的是"这个 section
 * 有没有数据可展示"）。这里描述的是**上游 `/v2/admin/*`、`/v2/users/*` 的资源契约**
 * （端点 → 我方 handler → 数据落点）。两者评价对象不同，混在一张表里会让
 * "端点实现了"被读成"后台页面做完了"。
 *
 * `status` 三档：
 *   - `implemented`：handler 在位，读写走真表，且有测试覆盖
 *   - `read-only`：只实现了上游的读面，写入仍走既有审计路由
 *   - `partial`：形态与上游不完全一致（例如送达通道未接）
 */

export type SurfaceStatus = "implemented" | "read-only" | "partial";

export type SurfaceResource = {
  /** 上游路径（不含版本前缀） */
  upstream: string;
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** 我方 handler 文件（相对仓库根） */
  route: string;
  /** 数据落点 */
  store: string;
  status: SurfaceStatus;
  note: string;
};

export const ADMIN_SURFACE: SurfaceResource[] = [
  { upstream: "/v2/admin/apps/config", method: "GET", route: "src/app/api/admin/apps/config/route.ts", store: "PlatformConfig(apps)", status: "read-only", note: "写入走 /api/ops/biomni/config。" },
  { upstream: "/v2/admin/auto-onboarding/config", method: "GET", route: "src/app/api/admin/auto-onboarding/config/route.ts", store: "PlatformConfig(auto-onboarding)", status: "read-only", note: "只存策略，不含已执行记录。" },
  { upstream: "/v2/admin/capabilities", method: "GET", route: "src/app/api/admin/capabilities/route.ts", store: "CAPABILITY_IDS × BIOAGENT_SKILLS × PlatformConfig(capabilities)", status: "partial", note: "84 条是契约 id 集；本地匹配结果带 matchKind，未匹配不编造名字。" },
  { upstream: "/v2/admin/capabilities/import-defaults", method: "GET", route: "src/app/api/admin/capabilities/import-defaults/route.ts", store: "PlatformConfig(capabilities)", status: "implemented", note: "GET 干跑、POST 落库（版本化 + 变更记录）。" },
  { upstream: "/v2/admin/changelog-assets/upload-url", method: "GET", route: "src/app/api/admin/changelog-assets/upload-url/route.ts", store: "对象存储预签名（库内只存 objectKey）", status: "implemented", note: "只放行图片/PDF/文本/JSON/zip，单文件 ≤ 25 MiB。" },
  { upstream: "/v2/admin/changelog-imports", method: "GET", route: "src/app/api/admin/changelog-imports/route.ts", store: "ChangelogImport + ChangelogEntry", status: "implemented", note: "url 来源明确拒绝（SSRF），只接受已解析条目。" },
  { upstream: "/v2/admin/changelogs", method: "GET", route: "src/app/api/admin/changelogs/route.ts", store: "ChangelogEntry", status: "implemented", note: "列表不带正文；正文在 /admin/changelogs/{slug}。" },
  { upstream: "/v2/admin/customer-buckets/config", method: "GET", route: "src/app/api/admin/customer-buckets/config/route.ts", store: "PlatformConfig(customer-buckets)", status: "read-only", note: "分桶规则。" },
  { upstream: "/v2/admin/customer-buckets/inventory", method: "GET", route: "src/app/api/admin/customer-buckets/inventory/route.ts", store: "Organization/OrganizationMember/UserWallet + 规则现算", status: "implemented", note: "成员现算不落快照；未配置区间时全部落 unassigned。" },
  { upstream: "/v2/admin/gpu-machine-limits/config", method: "GET", route: "src/app/api/admin/gpu-machine-limits/config/route.ts", store: "PlatformConfig(gpu-machine-limits)", status: "read-only", note: "配置面；准入判定仍在 run-admission。" },
  { upstream: "/v2/admin/iteration-limits/config", method: "GET", route: "src/app/api/admin/iteration-limits/config/route.ts", store: "PlatformConfig(iteration-limits)", status: "read-only", note: "0 表示不额外设限，不是无限额度。" },
  { upstream: "/v2/admin/model-overrides/config", method: "GET", route: "src/app/api/admin/model-overrides/config/route.ts", store: "PlatformConfig(model-overrides)", status: "read-only", note: "配置意图，不等于模型已授权。" },
  { upstream: "/v2/admin/model-routing/override-models", method: "GET", route: "src/app/api/admin/model-routing/override-models/route.ts", store: "PlatformConfig(model-routing/override-models)", status: "read-only", note: "与 model-routing 同命名空间。" },
  { upstream: "/v2/admin/notifications", method: "GET", route: "src/app/api/admin/notifications/route.ts", store: "NotificationTemplate + NotificationDelivery", status: "partial", note: "只有 in_app 通道；不给邮件/短信送达率。" },
  { upstream: "/v2/admin/skills", method: "GET", route: "src/app/api/admin/skills/route.ts", store: "BIOAGENT_SKILLS + SkillPublicationRequest + PlatformConfig(skills)", status: "implemented", note: "带 provenance / visibility / publicationStatus。" },
  { upstream: "/v2/admin/skills/publication-requests", method: "GET", route: "src/app/api/admin/skills/publication-requests/route.ts", store: "SkillPublicationRequest", status: "implemented", note: "POST 决策；批准同时把可见性提到 org。" },
  { upstream: "/v2/admin/skills/sync-metadata", method: "GET", route: "src/app/api/admin/skills/sync-metadata/route.ts", store: "本地索引摘要 → PlatformConfig(skills/sync-metadata)", status: "partial", note: "只同步本地索引摘要，不连上游技能仓。" },
  { upstream: "/v2/admin/skills/system", method: "GET", route: "src/app/api/admin/skills/system/route.ts", store: "BIOAGENT_SKILLS", status: "implemented", note: "系统技能切面。" },
  { upstream: "/v2/admin/skills/system/import-folder", method: "GET", route: "src/app/api/admin/skills/system/import-folder/route.ts", store: "PlatformConfig(skills/imports)", status: "partial", note: "必须配置允许根目录；只登记来源与文件清单，不搬文件。" },
  { upstream: "/v2/admin/skills/system/shared-access", method: "GET", route: "src/app/api/admin/skills/system/shared-access/route.ts", store: "PlatformConfig(skills/shared-access)", status: "implemented", note: "PUT 写入产生新版本 + 变更记录。" },
  { upstream: "/v2/admin/skills/user-created", method: "GET", route: "src/app/api/admin/skills/user-created/route.ts", store: "SkillPublicationRequest（非本地索引的 skillId）", status: "implemented", note: "判定依据是发布申请表，不是文件系统扫描。" },
  { upstream: "/v2/admin/skills/visibility-search", method: "GET", route: "src/app/api/admin/skills/visibility-search/route.ts", store: "PlatformConfig(skills/visibility/*)", status: "implemented", note: "visibility 必填；orgId 过滤共享范围。" },
  { upstream: "/v2/admin/team-profiles/config", method: "GET", route: "src/app/api/admin/team-profiles/config/route.ts", store: "PlatformConfig(team-profiles)", status: "read-only", note: "档位定义；不构成订阅或计费。" },
];

export const USER_SURFACE: SurfaceResource[] = [
  { upstream: "/v2/users/me/default-org", method: "GET", route: "src/app/api/users/me/default-org/route.ts", store: "OrganizationMember + active-organization cookie", status: "implemented", note: "以成员关系为准；cookie 只是「上次选的」，失效即回落第一个 active 组织。" },
  { upstream: "/v2/users/me/email/eligibility", method: "GET", route: "src/app/api/users/me/email/eligibility/route.ts", store: "User.email + UserEmailChange", status: "implemented", note: "邮箱打码返回；无送达通道时 canStartChange=false。" },
  { upstream: "/v2/users/me/email/change-request", method: "POST", route: "src/app/api/users/me/email/change-request/route.ts", store: "UserEmailChange（只存 token 哈希）", status: "partial", note: "生产环境无邮件通道时 501，不留下永远确认不了的 pending。" },
  { upstream: "/v2/users/me/email/change-confirm", method: "POST", route: "src/app/api/users/me/email/change-confirm/route.ts", store: "User.email + UserEmailChange", status: "implemented", note: "过期就地标 expired；确认后其余 pending 置 cancelled。" },
  { upstream: "/v2/users/me/external-api-keys", method: "GET", route: "src/app/api/users/me/external-api-keys/route.ts", store: "ApiKey（复用 settings/api-keys）", status: "implemented", note: "同一张表两张皮会分裂数据，所以委托既有 settings 面；明文只回一次。" },
  { upstream: "/v2/users/me/memory", method: "GET", route: "src/app/api/users/me/memory/route.ts", store: "UserMemory（raw SQL，单条文本）", status: "implemented", note: "上游是「一段用户文本」，不是条目列表；与全局 MemoryEpisode（查询签名缓存）不是一回事。" },
  { upstream: "/v2/users/me/onboarding", method: "GET", route: "src/app/api/users/me/onboarding/route.ts", store: "UserOnboarding", status: "implemented", note: "PATCH 幂等推进游标；restart 是唯一回退入口。" },
  { upstream: "/v2/users/me/onboarding-info", method: "GET", route: "src/app/api/users/me/onboarding-info/route.ts", store: "UserOnboarding + UserPersonalization + UserPreference", status: "implemented", note: "信号只做提示，不代用户推进游标。" },
  { upstream: "/v2/users/me/onboarding/suggest-tasks", method: "GET", route: "src/app/api/users/me/onboarding/suggest-tasks/route.ts", store: "PIPELINES（本地 pipeline 目录）", status: "partial", note: "不做个性化排序：没有可用的历史执行证据。" },
  { upstream: "/v2/users/me/personalization", method: "GET", route: "src/app/api/users/me/personalization/route.ts", store: "UserPersonalization", status: "implemented", note: "合并写入，每字段有长度上限。" },
  { upstream: "/v2/users/me/preferences", method: "GET", route: "src/app/api/users/me/preferences/route.ts", store: "UserPreference（settings 列集）", status: "implemented", note: "既有设置面已覆盖 codeLang/imageFormat/theme(classic|modern) 等，不另立一套偏好文档。" },
  { upstream: "/v2/users/me/tos", method: "GET", route: "src/app/api/users/me/tos/route.ts", store: "UserTosAcceptance", status: "implemented", note: "按版本幂等；条款正文不在本端点。" },
  { upstream: "/v2/users/invitations", method: "GET", route: "src/app/api/users/invitations/route.ts", store: "OrganizationInvitation（email 通道）+ InvitationCode", status: "partial", note: "GET 仍按会话手机号委托 organizations/invitations；POST 才走邮箱邀请，无邮件通道时如实标未送达。" },
  { upstream: "/v2/users/invitation-codes/consume", method: "GET", route: "src/app/api/users/invitation-codes/consume/route.ts", store: "InvitationCode + InvitationCodeRedemption", status: "implemented", note: "CAS 占位，同一用户重复兑换幂等。" },
];

export function surfaceCounts() {
  const count = (list: SurfaceResource[], status: SurfaceStatus) => list.filter((item) => item.status === status).length;
  return {
    admin: { total: ADMIN_SURFACE.length, implemented: count(ADMIN_SURFACE, "implemented"), readOnly: count(ADMIN_SURFACE, "read-only"), partial: count(ADMIN_SURFACE, "partial") },
    users: { total: USER_SURFACE.length, implemented: count(USER_SURFACE, "implemented"), readOnly: count(USER_SURFACE, "read-only"), partial: count(USER_SURFACE, "partial") },
    /** 不是 37 条全部"完整"——这个数字必须能被逐条复核 */
    fullyImplemented: count(ADMIN_SURFACE, "implemented") + count(USER_SURFACE, "implemented"),
  };
}
