/**
 * A08 — Changelogs 目录（服务端单一事实来源）
 *
 * 上游 `GET /v2/changelogs/latest` 的消费代码用 `changelog_id` 做去重键，并有
 * `content` 与 `attachments`（附件走 `/attachments/{id}/preview` 懒加载，INV-07 §1.4b）。
 * 我方没有 Notion 导入流水线，所以目录就是本文件；字段名与上游对齐，
 * 未来接 CMS/Notion 时只替换本文件的 loader，路由与前端契约不变。
 */

export type ChangelogAttachment = {
  id: string;
  filename: string;
  content_type: string;
  byte_size: number;
};

export type ChangelogEntry = {
  changelog_id: string;
  title: string;
  summary: string;
  content: string;
  published_at: string;
  tags: string[];
  attachments: ChangelogAttachment[];
};

/** 最近在前（`published_at` 降序），路由层不依赖该顺序，仍会显式排序。 */
export const CHANGELOG_CATALOG: readonly ChangelogEntry[] = [
  {
    changelog_id: "2026-12-01-chemistry-hpc-and-help-center",
    title: "化学与计算生物学能力升级：GROMACS 转 GA、GNINA/OpenGerminal 入库与帮助中心改版",
    summary: "HPC 工具目录扩展至 68 项（新增 GNINA、OpenGerminal；GROMACS GPU/CPU 转 GA），新增 enableKetcherPreviews 开关与 .ket/.rxn/.cdxml/.cml 格式支持，并上线 16 篇帮助中心与工作流指南。",
    content: [
      "## 算力与 HPC 工具目录（66 → 68）",
      "- `gromacs-gpu` 与 `gromacs-cpu` 正式从 `dev` 升级为 `ga`，生产租户按 GPU/CPU 权限直接可用。",
      "- 新增 `gnina`（CNN 打分分子对接，`Drug Discovery`，`dev`）与 `opengerminal`（靶向表位纳米抗体/scFv 设计，`Structure Prediction`，`dev`）。",
      "",
      "## 化学结构预览与开关",
      "- 编译期特性开关新增第 21 项 `enableKetcherPreviews`（默认 `false`），按上游口径门控 `.mol` 与 `.ket/.rxn/.cdxml/.cml` 的 Ketcher 预览及表格 2D 结构视图。",
      "- 上传与格式识别新增 `.ket`、`.rxn`、`.cdxml`、`.cml` 与 `.xyz`。",
      "",
      "## 帮助中心与领域工作流",
      "- 文档中心同步 Adaptive 模式与化学/算力更新，新增「更新动态」、基因组与病理影像内置查看器说明，以及药物化学化合物排序、DMPK 药代动力学（NCA）与靶点安全性评估三篇完整工作流指南。",
    ].join("\n"),
    published_at: "2026-12-01T06:00:00.000Z",
    tags: ["chemistry", "hpc", "docs"],
    attachments: [],
  },
  {
    changelog_id: "2026-11-30-org-member-write-surface",
    title: "组织成员写面：双向兼容路径 + 服务端「最后一名管理员」守卫",
    summary: "新增 /api/users/{uid}/organizations/{org}/<verb> 兼容面，并把最后管理员保护放进事务内。",
    content: [
      "## 变更",
      "- 新增 `DELETE|/deactivate|/reactivate|/role|/department` 五个兼容端点，与既有 `/api/organizations/{org}/members` 并存。",
      "- 「最后一名管理员」不再依赖前端禁用按钮：服务端在 serializable 事务内计数，回滚后返回 `last_admin`。",
      "- `enterpriseMemberManagementMode=idp_managed` 时所有成员写接口返回 403 并说明「由 IdP/SCIM 托管」。",
      "",
      "## 影响",
      "- 迁移期两套路径都能写；旧路径保留 CAS（expectedRole/expectedStatus）语义。",
    ].join("\n"),
    published_at: "2026-11-30T10:00:00.000Z",
    tags: ["organization", "rbac"],
    attachments: [],
  },
  {
    changelog_id: "2026-11-30-wss-dictation",
    title: "语音听写改为 WSS 流式直连",
    summary: "音频不再经过 HTTP 上传：会话端点只换短时 wss:// 凭证，PCM 16-bit mono 4096 样本/帧。",
    content: [
      "## 变更",
      "- `POST /api/dictation/sessions` 只换凭证，body 严格 `{sample_rate, dictation_id}`。",
      "- 采集固定 PCM 16-bit mono、4096 样本/帧；单次录音硬上限 5 分钟，停止原因 `time_limit`。",
      "- 回填用「覆盖层 + 双槽位」：`draft.before + committed + partial + draft.after`，不动 textarea 值，中文 IME 与撤销栈不受影响。",
      "",
      "## 为什么",
      "- 分片上传会让音频字节落在应用服务器上，并与上游协议不一致；上游全站只有 2 条 `/v2/dictation/*` 路由，无 upload 类端点。",
    ].join("\n"),
    published_at: "2026-11-30T09:30:00.000Z",
    tags: ["dictation"],
    attachments: [],
  },
  {
    changelog_id: "2026-11-29-account-self-service",
    title: "自助注销与个人数据导出（异步）",
    summary: "注销改为异步软删 + 匿名化队列，导出改为异步打包 + 限时下载链接。",
    content: [
      "## 变更",
      "- 注销申请进入限时冷静期，到期由后台作业执行匿名化并吊销全部会话。",
      "- 个人数据导出异步打包，返回一次性、限时（24h）下载链接。",
      "",
      "## 合规",
      "- 全部动作留痕：申请、取消、执行、失败都可审计；导出链接不可枚举、过期即失效。",
    ].join("\n"),
    published_at: "2026-11-29T08:00:00.000Z",
    tags: ["privacy", "pipl"],
    attachments: [],
  },
  {
    changelog_id: "2026-11-28-changelog-read-receipts",
    title: "更新日志：本地已读 + 跨设备回执",
    summary: "保留 localStorage 已读（最近 50 条），并可选同步服务端 last_read_at。",
    content: [
      "## 变更",
      "- 红点判定仍以本地 `dismissed-changelogs` 为准，最多保留 50 条（`slice(-50)`）。",
      "- 新增服务端已读回执，换设备不再重复弹窗；清缓存仍有本地兜底。",
    ].join("\n"),
    published_at: "2026-11-28T12:00:00.000Z",
    tags: ["changelog"],
    attachments: [],
  },
];

export function sortedChangelogs(): ChangelogEntry[] {
  return [...CHANGELOG_CATALOG].sort((left, right) =>
    right.published_at.localeCompare(left.published_at) || left.changelog_id.localeCompare(right.changelog_id),
  );
}

export function findChangelog(changelogId: string): ChangelogEntry | null {
  return CHANGELOG_CATALOG.find((entry) => entry.changelog_id === changelogId) ?? null;
}

export function latestChangelog(): ChangelogEntry | null {
  return sortedChangelogs()[0] ?? null;
}
