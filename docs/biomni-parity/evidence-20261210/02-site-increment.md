# 02 · 站点增量（biomni.stanford.edu）

## 目标与边界

- **问题**：站点相对「研究论文时期」增加了什么、现在还在不在提供服务、对外承诺与仓库是否一致。
- **方法**：真实浏览器渲染 7 条路由 + 主 bundle 静态解析 + 单文件资源直取。只读，未提交任何表单。
- **边界**：不登录、不提交申请、不触碰他人数据。

## 一句话结论

**站点已从「产品」退化为「公告牌 + 失效漏斗」。** 托管实例按公告于 2026-03-06 退役，独立域名 `app.biomni.stanford.edu` 现在返回 503；但首页仍在喊 "150 tools · Try it now!"，`/app` 仍把用户导到一个「申请内测名额」的表单，而那份写清「已退役」的公告页 `/notice` **不在任何导航里**。

## 站点形态（层 1 实测）

- 技术栈：Vite + React SPA，单 bundle `assets/index-DinksA3H.js`（1,096,461 B），构建自 Lovable（`cdn.gpteng.co/gptengineer.js`），含 Microsoft Clarity 埋点
- 路由 10 条：`/` `/app` `/auth` `/about` `/blog` `/blog/:postId` `/environment` `/faq` `/notice` `/team`
- 渲染实测：`/app` 302 到 `/auth`（`H1: Access Biomni`）；`/notice` 200 但无入口
- `localStorage` / `sessionStorage` 键：空（不可见状态全在 Cognito 侧）
- 表单 **0 个 `<form>`**，全靠按钮事件 → 符合层 1「表单数=0 但有输入框」的判定

## 增量一：内容时间线停在 2025-11

`/blog` 共 9 篇，主 bundle 内直接可见（client 端硬编码，无后端 CMS）：

| 日期 | 分类 | 标题 |
|---|---|---|
| 2025-11-18 | Partnership | AWS X Biomni: Production-Ready Biomedical AI Agents |
| 2025-11-05 | New Feature | Capturing Tacit Expertise with the Biomni Know-How Library |
| 2025-10-10 | Partnership | PyLabRobot × Biomni: Towards Agentic Lab Automation |
| 2025-09-16 | Partnership | Sage × Biomni: Unlocking Petabytes of Open Science Data |
| 2025-09-05 | Partnership | Consensus × Biomni: Agentic Literature Research |
| 2025-09-03 | Technical Report | Biomni-R0: Using RL to Hill-Climb Biomedical Reasoning Agents |
| 2025-07-29 | Partnership | scverse × Biomni: Democratizing Single-Cell Omics |
| 2025-07-21 | Partnership | Tamarind Bio X Biomni: Towards an AI Protein Designer |
| 2025-07-02 | Partnership | Anthropic X Biomni: Accelerating Biomedical Discoveries 100x Faster |

两篇最新内容正好对应仓库的两条增量主线：**Know-How Library（11-05）与 AWS 合作（11-18）** —— 站点公告早于代码合并（know_how 代码 11-03~11-06 落地），属同步发布而非事后宣传。

**2025-11-18 之后站点零更新**，与仓库 2026-11 的 FDA 修复完全脱节。

## 增量二：退役公告（关键，且被藏起来了）

`/notice` 原文（署名 Jure Leskovec，Professor of Computer Science, Stanford University）要点：

> "we must make the difficult decision to **retire the free, university-hosted instance** at https://biomni.stanford.edu."
> "The site will remain active **through Friday, March 6**. Please log in before this date to **export and download any data**."
> "**some members of our team have spun out an independent commercial entity Biomni Lab** ... at http://biomni.phylo.bio"

`Friday, March 6` 与 2026-03-06 的星期完全吻合（已用 `date` 核过：2026-03-06 是 Friday，2027-03-06 是 Saturday）。今天是 2026-12-10，**退役已过 9 个月**。

`/notice` 的可达性实测：

| 检查项 | 结果 |
|---|---|
| 首页 `<a href>` 集合含 `/notice`？ | **否**（仅 `/` `/about` `/auth` `/blog` `/environment` `/faq` `/team`） |
| 全站导航 | About / Environment / Team / Blog / FAQ / Paper / GitHub / Contact Us |
| bundle 内 `/notice` 出现次数 | 1（仅路由声明，无链接引用） |
| 页脚链接 | 无 Notice；仍写 `© 2025 Biomni` |

即：公告页是**孤岛路由**，只能靠直链访问。这解释了为什么大量二手教程仍在教人「点 Request access 进等待名单」。

## 增量三：产品面换成了 AWS 托管栈

bundle 里读出的后端（非猜测，是构建期注入的配置）：

| 项 | 值 |
|---|---|
| GraphQL 端点 | `https://owemy6nq2reizficdbef6rakvm.appsync-api.us-west-2.amazonaws.com/graphql` |
| 技术栈 | AWS Amplify + AppSync + Cognito（`aws_cognito_*` 键齐全） |
| 鉴权模式 | `API_KEY` / `AWS_IAM` / `AMAZON_COGNITO_USER_POOLS` / `OPENID_CONNECT` 四选一解析器 |
| 计算平台 | 官方 FAQ 自述：**AWS Fargate，16GB 内存 / 4 vCPU / 60GB 临时盘** |

**GraphQL 只有两个操作**，全站扫完就这两条：

```graphql
mutation CreateRegistrationRequest($input: CreateRegistrationRequestInput!, $condition: ...) {
  createRegistrationRequest(input: $input, condition: $condition) {
    id fullName jobTitle affiliation email country reason status inviteCode createdAt updatedAt __typename
  }
}
query GetRegistrationRequest($id: ID!) { getRegistrationRequest(id: $id) { ...同字段... } }
```

状态机（枚举原文）：`PENDING` → `APPROVED` / `REJECTED`，外加一个 `inviteCode` 字段。

**这里是最重要的负面结论**：bundle 里**没有任何任务执行通道** —— 无 `/run`、无 `sessionId`、无 EventSource/WebSocket 业务流、无推理端点。也就是说，曾经的「网页版跑 agent」执行面已经随托管实例一起消失，剩下的是纯粹的**申请—审批漏斗**。

旁证：`app.biomni.stanford.edu` 直接 GET 返回 `503 Service Temporarily Unavailable`（Cloud Run/负载均衡层无后端），而不是 404 或跳转。

## 增量四：对外承诺与仓库实测的偏差

| 指标 | 站点首页 | 仓库实测（main） | 偏差 |
|---|---|---|---|
| 工具 | 150 | 224 | 站点少报 74 |
| 数据库 | 59 | `data_lake_dict` 189 条 | 口径不同（59 为「网页数据库」分类，189 为数据湖文件） |
| 软件 | 105 | `library_content_dict` 113 条 | 站点少报 8 |

站点数字与 2025-06 论文口径一致，属「论文快照」，未随仓库增长更新。**不要把站点的 150 当成能力上限**。

另有一处链接陈旧：`Paper` 指向 `biorxiv.org/content/10.1101/2025.05.30.656746v1`（预印本），未指向期刊版。

## 增量五：`/environment` 目录页仍是能力展示主力

`H1: Databases`，Tab 分 `Databases / Specialized Tools / Software`，正文按 `query_uniprot`、`query_alphafold`、`blast_sequence` … 逐条列工具名与说明。列表用 Radix 虚拟滚动容器，DOM 快照一次只能取到当前屏的 33 条 —— **想核对总数必须滚到底，不能数 DOM**。

## 对 parity 的直接含义

- 站点**不再是**可对照的行为基准（执行面已下线），只能作为「声称层」参考，且声称层已停更 13 个月。
- 若 BioGenius 需要对齐「网页产品」，对齐对象已经变成 `biomni.phylo.bio`（见 03）。
- 站点的申请漏斗（AppSync + PENDING/APPROVED/REJECTED + inviteCode）可作为**准入流程的最小实现参考**，但它是为「已退役服务」服务的。
