import type { PrismaClient } from "@prisma/client";
import { invocationDurationMs, loadAgentRunQueueMetrics } from "./runtime-metrics";
import { BIOAGENT_ADMIN_CATALOG } from "./catalog";
import { biomniTool, biomniToolNames } from "@/lib/agent/biomni/registry";
import { BIOAGENT_SKILLS } from "@/lib/biomni/skills-index";
import type { AdminConsoleSection, ConsoleColumn, ConsoleData, ConsoleMetric, ConsoleQuery, ConsoleWindow } from "./console-types";

type Db = PrismaClient;
type Row = Record<string, string | number | null>;
type CatalogEntry = (typeof BIOAGENT_ADMIN_CATALOG)[number];

const C: Record<string, ConsoleColumn[]> = {
  jobs: [{ key: "id", label: "任务 ID" }, { key: "pipeline", label: "分析能力" }, { key: "status", label: "状态", format: "status" }, { key: "adapter", label: "执行器" }, { key: "cpus", label: "CPU 核数", format: "number" }, { key: "memMb", label: "内存（MB）", format: "number" }, { key: "leaseUntil", label: "工作租约到期", format: "date" }, { key: "createdAt", label: "创建时间", format: "date" }],
  users: [{ key: "id", label: "用户 ID" }, { key: "nickname", label: "昵称" }, { key: "organization", label: "组织" }, { key: "createdAt", label: "注册时间", format: "date" }],
  tools: [{ key: "id", label: "调用 ID" }, { key: "runId", label: "运行 ID" }, { key: "toolName", label: "工具" }, { key: "module", label: "模块" }, { key: "kind", label: "接入方式", format: "status" }, { key: "status", label: "调用状态", format: "status" }, { key: "startedAt", label: "开始时间", format: "date" }, { key: "endedAt", label: "结束时间", format: "date" }, { key: "durationMs", label: "记录耗时（毫秒）", format: "number" }],
  organizations: [{ key: "id", label: "组织 ID" }, { key: "name", label: "组织名称" }, { key: "slug", label: "标识" }, { key: "status", label: "状态", format: "status" }, { key: "members", label: "活跃成员", format: "number" }, { key: "createdAt", label: "创建时间", format: "date" }],
  plans: [{ key: "organizationId", label: "组织 ID" }, { key: "organization", label: "组织" }, { key: "dailyLimitFen", label: "日额度（元）", format: "money" }, { key: "dailyLimitScope", label: "日额度语义" }, { key: "maxConcurrent", label: "并发上限", format: "number" }, { key: "maxCpuCores", label: "CPU 上限", format: "number" }, { key: "maxMemoryMb", label: "内存上限（MB）", format: "number" }, { key: "timezone", label: "额度时区" }],
  ledgers: [{ key: "id", label: "流水 ID" }, { key: "userId", label: "用户 ID" }, { key: "kind", label: "类型", format: "status" }, { key: "amountFen", label: "金额（元）", format: "money" }, { key: "availableAfterFen", label: "可用余额（元）", format: "money" }, { key: "createdAt", label: "时间", format: "date" }],
  bills: [{ key: "id", label: "账单 ID" }, { key: "jobId", label: "任务 ID" }, { key: "billingAuthority", label: "账本权威", format: "status" }, { key: "status", label: "状态", format: "status" }, { key: "frozenFen", label: "冻结（元）", format: "money" }, { key: "actualFen", label: "实扣（元）", format: "money" }, { key: "createdAt", label: "创建时间", format: "date" }],
  config: [{ key: "namespace", label: "配置域" }, { key: "version", label: "版本", format: "number" }, { key: "createdAt", label: "更新时间", format: "date" }],
  skills: [{ key: "name", label: "技能" }, { key: "category", label: "领域" }, { key: "enabled", label: "本地目录状态", format: "status" }],
  capabilities: [{ key: "name", label: "工具" }, { key: "module", label: "模块" }, { key: "kind", label: "执行类别", format: "status" }, { key: "parameters", label: "参数数", format: "number" }],
  integrations: [{ key: "module", label: "工具模块" }, { key: "native", label: "本地调用数", format: "number" }, { key: "routed", label: "外部执行路由数", format: "number" }, { key: "status", label: "注册状态", format: "status" }],
  queries: [{ key: "kind", label: "消息类型" }, { key: "count", label: "消息数", format: "number" }],
  notifications: [
    { key: "id", label: "投递 ID" },
    { key: "recipientUserId", label: "收件用户" },
    { key: "eventKey", label: "事件键" },
    { key: "channel", label: "渠道", format: "status" },
    { key: "status", label: "状态", format: "status" },
    { key: "title", label: "标题" },
    { key: "readAt", label: "已读时间", format: "date" },
    { key: "createdAt", label: "记录时间", format: "date" },
  ],
  modelRegistrations: [
    { key: "runId", label: "运行 ID" },
    { key: "model", label: "登记模型" },
    { key: "status", label: "授权状态", format: "status" },
    { key: "issuedAt", label: "签发时间", format: "date" },
    { key: "validUntil", label: "有效期至", format: "date" },
    { key: "consumedAt", label: "预留消费时间", format: "date" },
    { key: "revokedAt", label: "撤销时间", format: "date" },
  ],
};

const NO_WINDOW: ConsoleWindow = {
  kind: "all-time",
  label: "无时间窗口",
  timezone: "UTC",
  definition: "该入口没有可查询的持久化数据源，因此不产出任何统计口径。",
};

const ALL_TIME_WINDOW: ConsoleWindow = {
  kind: "all-time",
  label: "全量累计（无时间筛选）",
  timezone: "UTC",
  definition: "按记录创建时间分页，不做时间范围过滤；金额一律为整数分。",
};

/** Per-section stating of what the numbers are counted over, so no figure is unlabelled. */
const SECTION_WINDOW_DEFINITION: Partial<Record<AdminConsoleSection, string>> = {
  users: "User 全量分页，按 createdAt 倒序、id 倒序；手机号/部门/认证字段不投影。",
  "enterprise-orgs": "Organization 全量分页，按 createdAt 倒序、id 倒序；成员数只统计 active 成员。",
  "query-analytics": "Conversation/Message 全量计数，role 聚合按 role 升序分页；不受 days 约束，不读取正文。",
  "tool-calls": "AgentToolInvocation 全量分页，按 startedAt 倒序、id 倒序；分面计数排除 status 筛选但保留搜索范围。",
  queue: "Job 全量分页（默认仅 queued/planning/running），按 createdAt 升序、id 升序；不读取租约令牌。AgentRun 卡片默认 queued/running，搜索 id/engineVersion，保留状态筛选；两表独立计数，不做跨表去重；days 不适用。",
  reports: "AgentArtifact 全量分页，按 createdAt 倒序、id 倒序；仅元数据，不含 URI 与正文。",
  credits: "WalletLedger 全量分页，按 createdAt 倒序、id 倒序；分面按 kind 汇总，保留搜索范围。",
  "billing-usage": "TaskBill 全量分页，按 createdAt 倒序、id 倒序；分面按 status 汇总实扣分。",
  "organization-plans": "OrganizationEntitlement 按 updatedAt 倒序；用量为该组织全部历史窗口累计，不是当日可用额度。",
  skills: "本地技能索引全量过滤后分页，按索引顺序；不受 days 约束。",
  capabilities: "本地可调用工具注册表全量过滤后分页，按注册顺序；不受 days 约束。",
  integrations: "由本地工具注册表按 module 聚合后分页，全量过滤；不代表远端连通性。",
  changelogs: "PlatformConfigChange 全量分页，按 createdAt 倒序、id 倒序；不投影配置键与正文。",
  "model-routing": "PlatformConfigChange（model-routing/flags）全量分页，按 createdAt 倒序、id 倒序。",
};

function windowFor(section: AdminConsoleSection, days: number): ConsoleWindow {
  if (section === "dashboard" || section === "dashboard/legacy" || section === "insights") {
    return {
      kind: "utc-day-range",
      days,
      label: `近 ${days} 个 UTC 自然日（含今日）`,
      timezone: "UTC",
      definition: "趋势按 Job.createdAt 落在 [UTC 当日 00:00, +1 天) 内计数；卡片里的用户/任务/组织/工具调用/扣款为全量累计，不受 days 约束。",
    };
  }
  const definition = SECTION_WINDOW_DEFINITION[section];
  return definition ? { ...ALL_TIME_WINDOW, definition } : ALL_TIME_WINDOW;
}

function empty(entry: CatalogEntry, query: ConsoleQuery, availability: ConsoleData["availability"], source: string, notice: string, columns: ConsoleColumn[] = []): ConsoleData {
  return {
    section: query.section, title: entry.label, description: entry.note, availability, notice, source,
    generatedAt: new Date().toISOString(), window: availability === "unavailable" ? NO_WINDOW : ALL_TIME_WINDOW,
    columns, rows: [], total: 0, take: query.take, skip: query.skip, metrics: [],
  };
}

function page<T>(rows: T[], query: ConsoleQuery, project: (row: T) => Row, columns: ConsoleColumn[], extra: Partial<ConsoleData> = {}, alreadyPaged = false): ConsoleData {
  return {
    section: query.section,
    title: "",
    description: "",
    availability: "available",
    source: "BioAgent database",
    generatedAt: new Date().toISOString(),
    window: ALL_TIME_WINDOW,
    columns,
    rows: (alreadyPaged ? rows : rows.slice(query.skip, query.skip + query.take)).map(project),
    total: rows.length,
    take: query.take,
    skip: query.skip,
    metrics: [],
    ...extra,
  };
}

function matches(value: string | null | undefined, q: string) {
  return !q || (value ?? "").toLocaleLowerCase().includes(q.toLocaleLowerCase());
}

const unavailable: Partial<Record<AdminConsoleSection, string>> = {
  compactions: "当前没有上下文压缩事件表，无法显示压缩前后记录。",
  invitations: "当前没有组织邀请记录或邀请状态。",
  "shared-drives": "当前没有共享盘及访问控制记录。",
  apps: "当前没有已注册应用及授权记录。",
  coupons: "当前没有优惠券发行、兑换和余额记录。",
  "prompt-debug": "当前没有经过授权与脱敏的提示词版本及调用记录。",
  evaluations: "当前没有评测运行、数据集版本及评分记录。",
  "enterprise-signal": "当前没有已定义的企业信号读模型。",
  "bms-signal": "当前没有已定义的 BMS 信号读模型。",
};

/** Read-only admin data assembled from existing persisted records and local catalogs. */
export async function loadBioAgentAdminConsole(db: Db, query: ConsoleQuery): Promise<ConsoleData> {
  const entry = BIOAGENT_ADMIN_CATALOG.find((item) => item.id === query.section);
  if (!entry) throw new Error("unsupported_console_section");
  const unavailableReason = unavailable[query.section];
  if (unavailableReason) return empty(entry, query, "unavailable", "未配置持久化数据源", unavailableReason);

  let result: ConsoleData;
  if (["dashboard", "dashboard/legacy", "insights"].includes(query.section)) {
    const days = query.days;
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const [users, jobs, organizations, tools, completedBills, byStatus, daily] = await Promise.all([
      db.user.count(), db.job.count(), db.organization.count(), db.agentToolInvocation.count(),
      db.taskBill.aggregate({ where: { status: { in: ["settled", "forfeit"] } }, _sum: { actualFen: true } }),
      db.job.groupBy({ by: ["status"], _count: { _all: true } }),
      Promise.all(Array.from({ length: days }, async (_, i) => {
        const start = new Date(today.getTime() - (days - i - 1) * 86_400_000);
        const end = new Date(start.getTime() + 86_400_000);
        return { label: start.toISOString().slice(0, 10), value: await db.job.count({ where: { createdAt: { gte: start, lt: end } } }) };
      })),
    ]);
    const statuses = byStatus.map((row) => ({ kind: row.status, count: row._count._all })).sort((a, b) => a.kind.localeCompare(b.kind));
    // An empty ledger is a known zero, not unknown: `_sum` is null only when no row matched.
    const settledFen = completedBills._sum.actualFen ?? 0;
    result = {
      section: query.section, title: entry.label,
      description: query.section === "dashboard/legacy" ? "历史入口使用当前可核验的运行数据；独立旧版指标未被确认。" : entry.note,
      availability: "partial", notice: "任务趋势按任务创建时间统计；模型 token、模型成本与上游私有指标未持久化。",
      source: "User, Job, Organization, AgentToolInvocation, TaskBill",
      generatedAt: new Date().toISOString(), window: ALL_TIME_WINDOW,
      columns: [{ key: "kind", label: "任务状态", format: "status" }, { key: "count", label: "数量", format: "number" }],
      rows: statuses.slice(query.skip, query.skip + query.take), total: statuses.length, take: query.take, skip: query.skip,
      metrics: [
        { label: "用户", value: users, hint: "全量累计，不受 days 约束" },
        { label: "累计任务", value: jobs, hint: "Job 记录总数，不含普通对话；完成后不减少，不受时间范围筛选影响" },
        { label: "组织", value: organizations, hint: "全量累计，不受 days 约束" },
        { label: "工具调用记录", value: tools, hint: "全量累计，不受 days 约束" },
        { label: "已实际扣款", value: settledFen, format: "money", hint: "含结算与熔断扣款，不含冻结；无此类账单时为 0" },
        { label: "LLM 调用", value: null, hint: "模型调用事件未持久化" },
      ],
      series: daily,
    };
    if (query.section === "insights") result.description = "按所选时间范围展示任务状态和实际创建量，不推断因果或科研效果。";
    if (query.section === "dashboard/legacy") result.notice = "参考路由存在；这里展示可核验的BioAgent数据，未声称复刻旧版私有图表。";
  } else if (query.section === "query-analytics") {
    const [conversations, messages, roles] = await Promise.all([
      db.conversation.count(), db.message.count(), db.message.groupBy({ by: ["role"], _count: { _all: true } }),
    ]);
    const rows = roles.map((r) => ({ kind: r.role, count: r._count._all })).sort((a, b) => a.kind.localeCompare(b.kind));
    result = { ...empty(entry, query, "partial", "Conversation.count + Message.groupBy(role)", "只统计消息数量和角色；不读取或展示搜索词、提示词或消息正文。", C.queries),
      metrics: [{ label: "对话数", value: conversations, hint: "全量累计，不受 days 约束" }, { label: "消息数", value: messages, hint: "全量累计，不受 days 约束" }],
      rows: rows.slice(query.skip, query.skip + query.take), total: rows.length };
  } else if (query.section === "llm-metrics") {
    // Model registrations and approvals are persisted policy evidence, not
    // provider-call telemetry. Never expose receipt tokens or their payload.
    const where = query.q
      ? { OR: [{ model: { contains: query.q } }, { runId: { contains: query.q } }, { status: { contains: query.q } }] }
      : {};
    const [rows, total, approvals, byStatus, byModel] = await Promise.all([
      db.agentModelRegistrationReceipt.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { receiptId: "desc" }],
        skip: query.skip,
        take: query.take,
        select: { runId: true, model: true, status: true, issuedAt: true, validUntil: true, consumedAt: true, revokedAt: true },
      }),
      db.agentModelRegistrationReceipt.count({ where }),
      db.agentModelApproval.count(),
      db.agentModelRegistrationReceipt.groupBy({ by: ["status"], where, _count: { _all: true } }),
      db.agentModelRegistrationReceipt.groupBy({ by: ["model"], where, _count: { _all: true } }),
    ]);
    result = page(rows, query, (r) => ({
      runId: r.runId, model: r.model, status: r.status,
      issuedAt: r.issuedAt.toISOString(), validUntil: r.validUntil.toISOString(),
      consumedAt: r.consumedAt?.toISOString() ?? null, revokedAt: r.revokedAt?.toISOString() ?? null,
    }), C.modelRegistrations, {
      total,
      availability: "partial",
      source: "AgentModelRegistrationReceipt, AgentModelApproval (receiptToken/payload omitted)",
      notice: "仅为经批准运行的模型登记凭据与生命周期；不代表模型已实际调用，也没有token、provider时延或实际模型成本统计。列表按搜索过滤；批准数为全量。",
      metrics: [
        { label: "匹配模型登记", value: total },
        { label: "已批准运行", value: approvals, hint: "全量累计，不受搜索条件约束" },
        ...byStatus.map((row) => ({ label: `登记状态 · ${row.status}`, value: row._count._all })),
        ...byModel.map((row) => ({ label: `登记模型 · ${row.model}`, value: row._count._all })),
      ],
    }, true);
  } else if (query.section === "notifications") {
    // WB3A: real in-app delivery records. `partial`, not `implemented`: only
    // in_app/recorded rows exist — this view must never read as external
    // (email/SMS) delivery evidence, and the ops Feishu channel stays separate.
    const facet = query.q
      ? { OR: [{ title: { contains: query.q } }, { eventKey: { contains: query.q } }, { recipientUserId: { contains: query.q } }] }
      : {};
    const [rows, total, unread, templates] = await Promise.all([
      db.notificationDelivery.findMany({
        where: { ...facet, channel: "in_app", status: "recorded" },
        orderBy: [{ id: "desc" }],
        skip: query.skip,
        take: query.take,
        select: { id: true, recipientUserId: true, eventKey: true, channel: true, status: true, title: true, readAt: true, createdAt: true },
      }),
      db.notificationDelivery.count({ where: { ...facet, channel: "in_app", status: "recorded" } }),
      db.notificationDelivery.count({ where: { readAt: null, channel: "in_app", status: "recorded" } }),
      db.notificationTemplate.count(),
    ]);
    result = page(
      rows,
      query,
      (r) => ({
        id: r.id, recipientUserId: r.recipientUserId, eventKey: r.eventKey, channel: r.channel,
        status: r.status, title: r.title, readAt: r.readAt ? r.readAt.toISOString() : null, createdAt: r.createdAt.toISOString(),
      }),
      C.notifications,
      {
        total,
        availability: "partial",
        source: "NotificationTemplate, NotificationDelivery",
        notice: "仅站内 in-app recorded 记录；列表与匹配投递按搜索条件过滤，未读与模板为全量统计。不包含邮件/短信送达证据，运维 Feishu 通知不代表用户送达。",
        metrics: [
          { label: "匹配投递", value: total },
          { label: "未读", value: unread },
          { label: "模板", value: templates },
        ],
      },
      true,
    );
  } else if (query.section === "users") {
    const where = query.q ? { OR: [{ id: { contains: query.q } }, { nickname: { contains: query.q } }, { orgName: { contains: query.q } }] } : {};
    const [rows, total] = await Promise.all([
      db.user.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: query.skip, take: query.take, select: { id: true, nickname: true, orgName: true, createdAt: true } }),
      db.user.count({ where }),
    ]);
    result = page(rows, query, (r) => ({ id: r.id, nickname: r.nickname, organization: r.orgName, createdAt: r.createdAt.toISOString() }), C.users, { total, source: "User (phone, department, and authentication fields omitted)", metrics: [{ label: "匹配用户", value: total }] }, true);
  } else if (query.section === "tool-calls") {
    // Facets keep the search scope but drop the status filter, so the other
    // statuses stay visible while the table is filtered.
    const facet = query.q ? { OR: [{ toolName: { contains: query.q } }, { runId: { contains: query.q } }] } : {};
    const where = { ...(query.status ? { status: query.status } : {}), ...facet };
    const [rows, total, all] = await Promise.all([
      db.agentToolInvocation.findMany({ where, orderBy: [{ startedAt: "desc" }, { id: "desc" }], skip: query.skip, take: query.take, select: { id: true, toolName: true, status: true, runId: true, startedAt: true, endedAt: true } }),
      db.agentToolInvocation.count({ where }), db.agentToolInvocation.groupBy({ by: ["status"], where: facet, _count: { _all: true } }),
    ]);
    result = page(rows, query, (r) => ({ id: r.id, runId: r.runId, toolName: r.toolName, module: r.toolName.split(".")[0] || "tool", kind: "recorded call", status: r.status, startedAt: r.startedAt.toISOString(), endedAt: r.endedAt?.toISOString() ?? null, durationMs: invocationDurationMs(r.startedAt, r.endedAt) }), C.tools, {
      total, source: "AgentToolInvocation (arguments/results omitted)",
      metrics: all.map((r) => ({ label: `${r.status} 笔数`, value: r._count._all })).sort((a, b) => a.label.localeCompare(b.label)),
    }, true);
  } else if (query.section === "queue") {
    const observedAt = new Date();
    const runMetrics = await loadAgentRunQueueMetrics(db, query, observedAt);
    const active = ["queued", "planning", "running"];
    const where = { status: query.status || { in: active }, ...(query.q ? { OR: [{ id: { contains: query.q } }, { pipelineId: { contains: query.q } }] } : {}) };
    const [rows, total] = await Promise.all([
      db.job.findMany({ where, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip: query.skip, take: query.take, select: { id: true, pipelineId: true, adapter: true, status: true, cpus: true, memMb: true, workerLeaseUntil: true, createdAt: true } }),
      db.job.count({ where }),
    ]);
    result = page(rows, query, (r) => ({ id: r.id, pipeline: r.pipelineId, status: r.status, adapter: r.adapter, cpus: r.cpus, memMb: r.memMb, leaseUntil: r.workerLeaseUntil?.toISOString() ?? null, createdAt: r.createdAt.toISOString() }), C.jobs, { total, source: "Job rows + AgentRun counts (lease tokens and workflow payloads omitted)", availability: "partial", notice: "表格仅为 Job；AgentRun 独立计数，两者可能关联同一工作，不能相加为去重任务总量。租约过期不代表恢复成功。", metrics: [{ label: "匹配任务", value: total, hint: "Job；按当前搜索/状态过滤，不包含 AgentRun" }, ...runMetrics] }, true);
  } else if (query.section === "enterprise-orgs") {
    const where = { ...(query.status ? { status: query.status } : {}), ...(query.q ? { OR: [{ id: { contains: query.q } }, { name: { contains: query.q } }, { slug: { contains: query.q } }] } : {}) };
    const [rows, total, members] = await Promise.all([
      db.organization.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: query.skip, take: query.take, select: { id: true, name: true, slug: true, status: true, createdAt: true } }),
      db.organization.count({ where }), db.organizationMember.groupBy({ by: ["organizationId"], where: { status: "active" }, _count: { _all: true } }),
    ]);
    const map = new Map(members.map((m) => [m.organizationId, m._count._all]));
    result = page(rows, query, (r) => ({ ...r, createdAt: r.createdAt.toISOString(), members: map.get(r.id) ?? 0 }), C.organizations, { total, source: "Organization + active OrganizationMember", metrics: [{ label: "组织", value: total }] }, true);
  } else if (query.section === "organization-plans") {
    // The UI renders the joined organization name (not the raw id), so search must
    // resolve `q` against both the organization id and its display name before
    // filtering entitlements. When `q` is empty we keep the full, unfiltered scope.
    const matchingOrganizationIds = query.q
      ? (await db.organization.findMany({
          where: { OR: [{ id: { contains: query.q } }, { name: { contains: query.q } }] },
          select: { id: true },
        })).map((r) => r.id)
      : null;
    const where = matchingOrganizationIds ? { organizationId: { in: matchingOrganizationIds } } : {};
    const [entitlements, total] = await Promise.all([
      db.organizationEntitlement.findMany({ where, orderBy: [{ updatedAt: "desc" }, { organizationId: "asc" }], skip: query.skip, take: query.take, select: { organizationId: true, dailyLimitFen: true, maxConcurrent: true, maxCpuCores: true, maxMemoryMb: true, timezone: true } }),
      db.organizationEntitlement.count({ where }),
    ]);
    const organizationIds = entitlements.map((r) => r.organizationId);
    const [organizations, windows] = await Promise.all([
      db.organization.findMany({ where: { id: { in: organizationIds } }, select: { id: true, name: true } }),
      db.organizationUsageWindow.groupBy({ by: ["organizationId"], where: { organizationId: { in: organizationIds } }, _sum: { reservedFen: true, consumedFen: true }, _count: { _all: true } }),
    ]);
    const org = new Map(organizations.map((r) => [r.id, r.name]));
    const usage = new Map(windows.map((r) => [r.organizationId, r]));
    const rows = entitlements.map((r) => ({
      organizationId: r.organizationId,
      // A missing organization row is stated as unknown rather than reusing the id as a name.
      organization: org.get(r.organizationId) ?? "（组织记录不可见）",
      dailyLimitFen: r.dailyLimitFen,
      // Schema contract: null means no daily allowance cap, not an infinite wallet and not zero.
      dailyLimitScope: r.dailyLimitFen === null ? "未设日额度上限（≠无限钱包）" : "已设日额度上限",
      maxConcurrent: r.maxConcurrent, maxCpuCores: r.maxCpuCores, maxMemoryMb: r.maxMemoryMb, timezone: r.timezone,
    }));
    const windowCount = [...usage.values()].reduce((n, r) => n + r._count._all, 0);
    const reservedFen = [...usage.values()].reduce((n, r) => n + (r._sum.reservedFen ?? 0), 0);
    const consumedFen = [...usage.values()].reduce((n, r) => n + (r._sum.consumedFen ?? 0), 0);
    result = page(rows, query, (r) => r, C.plans, {
      source: "OrganizationEntitlement + OrganizationUsageWindow", total,
      // The column and the notice both state the null contract, so a client that only
      // renders numbers cannot silently read null as "zero allowance left".
      notice: "日额度（元）为 null 表示该组织未设日额度上限（不等同于额度为 0 或已用尽）。",
      metrics: [
        { label: "匹配组织额度", value: total },
        { label: "本页组织历史预占", value: reservedFen, format: "money", hint: "仅当前页组织的历史窗口合计，不是当日可用额度" },
        { label: "本页组织历史消耗", value: consumedFen, format: "money", hint: "仅当前页组织的历史窗口合计" },
        { label: "本页组织历史窗口", value: windowCount, hint: "当前页组织的历史窗口数，非本日已用额度" },
      ],
    }, true);
  } else if (["credits", "billing-usage"].includes(query.section)) {
    if (query.section === "credits") {
      const facet = query.q ? { OR: [{ userId: { contains: query.q } }, { kind: { contains: query.q } }] } : {};
      const where = { ...(query.status ? { kind: query.status } : {}), ...facet };
      const [rows, total, kinds] = await Promise.all([
        db.walletLedger.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: query.skip, take: query.take, select: { id: true, userId: true, kind: true, amountFen: true, availableAfterFen: true, createdAt: true } }),
        db.walletLedger.count({ where }), db.walletLedger.groupBy({ by: ["kind"], where: facet, _sum: { amountFen: true }, _count: { _all: true } }),
      ]);
      const kindMetrics = kinds.sort((a, b) => a.kind.localeCompare(b.kind)).flatMap((r): ConsoleMetric[] => [
        { label: `${r.kind} 笔数`, value: r._count._all },
        { label: `${r.kind} 金额`, value: r._sum.amountFen ?? 0, format: "money", hint: "同类型流水金额合计，整数分" },
      ]);
      result = page(rows, query, (r) => ({ id: r.id, userId: r.userId, kind: r.kind, amountFen: r.amountFen, availableAfterFen: r.availableAfterFen, createdAt: r.createdAt.toISOString() }), C.ledgers, { total, source: "WalletLedger (note and identifiers omitted)", metrics: kindMetrics }, true);
    } else {
      const facet = query.q ? { jobId: { contains: query.q } } : {};
      const where = { ...(query.status ? { status: query.status } : {}), ...facet };
      const [rows, total, status] = await Promise.all([
        db.taskBill.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: query.skip, take: query.take, select: { id: true, jobId: true, billingAuthority: true, status: true, frozenFen: true, actualFen: true, createdAt: true } }),
        db.taskBill.count({ where }), db.taskBill.groupBy({ by: ["status"], where: facet, _count: { _all: true }, _sum: { actualFen: true } }),
      ]);
      const statusMetrics = status.sort((a, b) => a.status.localeCompare(b.status)).flatMap((r): ConsoleMetric[] => [
        { label: `${r.status} 笔数`, value: r._count._all },
        { label: `${r.status} 实扣`, value: r._sum.actualFen ?? 0, format: "money", hint: "同状态实扣金额合计，整数分" },
      ]);
      result = page(rows, query, (r) => ({ id: r.id, jobId: r.jobId, billingAuthority: r.billingAuthority, status: r.status, frozenFen: r.frozenFen, actualFen: r.actualFen, createdAt: r.createdAt.toISOString() }), C.bills, { total, source: "TaskBill", metrics: statusMetrics }, true);
    }
  } else if (query.section === "skills") {
    const filtered = BIOAGENT_SKILLS.filter((r) => matches(`${r.name} ${r.category}`, query.q) && (!query.status || String(r.enabled) === query.status));
    result = page(filtered, query, (r) => ({ name: r.name, category: r.category, enabled: r.enabled ? "本地已登记" : "已禁用" }), C.skills, { source: "Local BioAgent skill index", availability: "partial", notice: "本地目录记录不证明上游技能包已发布、安装或可执行。", metrics: [{ label: "本地登记技能", value: filtered.length }] });
  } else if (query.section === "capabilities") {
    const names = biomniToolNames();
    const tools = names.map((name) => biomniTool(name)).filter((v): v is NonNullable<typeof v> => Boolean(v));
    const filtered = tools.filter((r) => matches(`${r.name} ${r.module} ${r.kind}`, query.q) && (!query.status || r.kind === query.status));
    result = page(filtered, query, (r) => ({ name: r.name, module: r.module, kind: r.kind, parameters: r.params.length }), C.capabilities, { source: "Local callable tool registry", availability: "partial", notice: "这里只列本地注册工具；不等于参考记录的 84 项能力或全面执行器验收。", metrics: [{ label: "本地注册工具", value: tools.length }] });
  } else if (query.section === "integrations") {
    const tools = biomniToolNames().map((name) => biomniTool(name)).filter((v): v is NonNullable<typeof v> => Boolean(v));
    const modules = [...new Set(tools.map((t) => t.module))].map((module) => ({
      module, native: tools.filter((t) => t.module === module && t.kind === "native").length,
      routed: tools.filter((t) => t.module === module && t.kind === "routed").length, status: "本地目录存在；连接健康未核验",
    })).filter((r) => matches(r.module, query.q));
    result = page(modules, query, (r) => r, C.integrations, { source: "BioAgent local tool registry", availability: "partial", notice: "注册/路由分类不代表外部凭据存在、远端可达或连接健康。", metrics: [{ label: "本地工具模块", value: modules.length }] });
  } else if (query.section === "changelogs" || query.section === "model-routing") {
    const namespaces = query.section === "model-routing" ? ["model-routing", "flags"] : undefined;
    const where = { ...(namespaces ? { namespace: { in: namespaces } } : {}), ...(query.q ? { OR: [{ namespace: { contains: query.q } }, { key: { contains: query.q } }] } : {}) };
    const [rows, total] = await Promise.all([
      db.platformConfigChange.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: query.skip, take: query.take, select: { namespace: true, key: true, version: true, createdAt: true } }),
      db.platformConfigChange.count({ where }),
    ]);
    result = page(rows, query, (r) => ({ namespace: r.namespace, version: r.version, createdAt: r.createdAt.toISOString() }), C.config, { total, source: "PlatformConfigChange metadata (keys and configuration values omitted)", availability: "partial", notice: query.section === "model-routing" ? "显示已版本化的编辑配置变更；不表示运行中的provider/model路由已读取这些值。" : "显示版本化配置的变更元数据；配置键、变更理由和配置正文因敏感风险而省略。", metrics: [{ label: "变更记录", value: total }] }, true);
  } else if (query.section === "reports") {
    const where = query.q ? { OR: [{ id: { contains: query.q } }, { runId: { contains: query.q } }, { mediaType: { contains: query.q } }] } : {};
    const [rows, total] = await Promise.all([
      db.agentArtifact.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: query.skip, take: query.take, select: { id: true, runId: true, mediaType: true, sizeBytes: true, createdAt: true } }),
      db.agentArtifact.count({ where }),
    ]);
    result = page(rows, query, (r) => ({ id: r.id, runId: r.runId, mediaType: r.mediaType, sizeBytes: r.sizeBytes.toString(), createdAt: r.createdAt.toISOString() }),
      [{ key: "id", label: "产物 ID" }, { key: "runId", label: "运行 ID" }, { key: "mediaType", label: "媒体类型" }, { key: "sizeBytes", label: "字节数" }, { key: "createdAt", label: "创建时间", format: "date" }],
      { total, source: "AgentArtifact metadata (URI, name, content, and manifest omitted)", availability: "partial", notice: "显示任务产物元数据；没有报告类型字段，不能据此认定为已审阅报告。", metrics: [{ label: "任务产物", value: total }] }, true);
  } else {
    return empty(entry, query, "unavailable", "未配置持久化数据源", "此参考管理入口尚无BioAgent读模型。不会用其他类型的数据填充。", []);
  }

  result.title = entry.label;
  result.window = windowFor(query.section, query.days);
  if (!result.description) result.description = entry.note;
  const statusSupported = ["tool-calls", "queue", "enterprise-orgs", "credits", "billing-usage", "skills", "capabilities"].includes(query.section);
  const searchSupported = ["users", "tool-calls", "queue", "enterprise-orgs", "organization-plans", "credits", "changelogs", "model-routing", "reports", "skills", "capabilities", "integrations", "notifications", "llm-metrics"].includes(query.section);
  if (query.status && !statusSupported) result.notice = [result.notice, "本入口不支持状态筛选，已忽略该筛选条件。"].filter(Boolean).join(" ");
  if (query.q && !searchSupported) result.notice = [result.notice, "本入口不支持文本搜索，已忽略该搜索条件。"].filter(Boolean).join(" ");
  return result;
}
