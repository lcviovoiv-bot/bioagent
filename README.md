# 智生云算（智生 Agent）

一站式 AI 驱动的自动化生信分析平台。用户与 **智生** 对话、上传数据、确认分析计划后，积分预冻结并调度计算（首期 Local/Mock；天河新一代 `yhbatch` 模板见 `pipelines/submit_rna_seq.yhbatch.sh`）。

## 本地运行

```bash
cp .env.example .env
npm install
npx prisma generate
npm run db:reset
npm test
npm run dev
```

打开 http://127.0.0.1:43127

- 演示登录：`13800138000` / `demo1234`（中南大学 · 林研，钱包 200 积分）
- 工作台：左智生对话 · 中文件与计划确认 · 右任务账单
- 钱包 `/wallet`（微信 / 支付宝 / 企微 / 云闪付沙箱）· 开票 `/invoices` · 运维 `/ops`
- BioGenius 网关：`npm run biogenius:gateway`（`:43128`，缺 venv 时会自动创建并装依赖）；对话里 ChIP / 单细胞 / Hi-C 走 Plan Agent
- **系统依赖**：Debian/Ubuntu 需 `python3-venv`（或 `python3.12-venv`），否则 `python3 -m venv` 失败 → 网关起不来 → `fetch failed`。安装：`sudo apt install python3.12-venv`
- 网关是常驻 **uvicorn** 进程，**不能**跑在 Vercel Serverless 上；本地 / 桌面演示 / 自管 VM 另开终端跑上述命令。Next 通过 `BIOGENIUS_GATEWAY`（默认 `http://127.0.0.1:43128`）调用 `/health`、`/plan`、`/execute`
- `biogenius-v1` 确认前必须先 `/plan`。`useDemoData=true` 时用 Class-1 template PLAN（无 LLM）；生产路径仍需 `DEEPSEEK_API_KEY` / `LLM_API_KEY`

未确认计划不会扣费。完成后按实际核时 + Token **多退少补**。欠费熔断不会把可用余额清零。

## Go 控制面

Go 控制面在 [`control/`](control/)（Postgres）：鉴权与会话、钱包预冻结 / 结算 / 熔断、Mock HPC 作业、`bgctl`。默认 `:18080`。演示手机号 `13800000000` / 密码 `demo1234`（初始 100000 fen）。说明见 [`control/README.md`](control/README.md)。

Next 默认仍用 Prisma 处理登录、钱包和作业。`BIOGENIUS_CONTROL_PROXY=1` 时，这些路由改走 `biogeniusd`（`BIOGENIUS_CONTROL_URL`，默认 `http://127.0.0.1:18080`）：`/api/auth/login`、`/api/auth/logout`、`/api/auth/me`、`/api/wallet`（含 `POST /api/wallet/freeze|settle|forfeit`）、`/api/jobs`、`POST /api/plans/:id/confirm`。两边的会话 cookie 都叫 `zs_session`；代理转发 `Cookie` 和 `Set-Cookie`，并在没有 cookie 时按 Next 的顺序用 `X-Auth-Token` 或 `Authorization: Bearer` 补上。登录 JSON 会带上从 cookie 取出的 `token`，现有登录页才能 `saveSession`。计划起草、聊天、发票、支付、短信注册和 Python 网关继续走 Next。代理打开时计划确认创建的是 Go mock 作业（先冻结再提交），终态结算在 `POST /api/jobs/:id/sync`，取消在 `DELETE /api/jobs/:id`。和 `biogeniusd` 一起跑、以及代理冒烟的 curl，在 [`control/README.md`](control/README.md) 的 P3 一节。

充值会写入 `RechargeOrder`（与钱包分账同一笔流水）。可对已完成充值订单申请增值税发票；运维在 `/ops` 手工回填发票号码后标记已开票。

## 数据接入

| 场景 | 做法 |
|------|------|
| **最优**：数据已在 Server/超算 | CLI / 工作台 **登记绝对路径**（`hpc:///...`），不搬字节，任务就近读 |
| **网页**：按体积自动分流 | ≤50MB 直传；50MB–5GB 分片（8MB）；>5GB 对象存储多分片（64MB，上限 50GB） |
| **兜底**：必须进平台对象存储 | `biogenius sync` 流式直传（不经网页表单、不经 Next 内存） |

网页支持拖拽、多选与「打开文件夹」。上传表格后会自动体检（counts / metadata / DEG）。

```bash
npm run biogenius -- login --phone 13800138000 --password demo1234
npm run biogenius -- dataset register-path /data/wgs/sample_R1.fastq.gz
npm run biogenius -- dataset create --name cohort-A
npm run biogenius -- sync ./fastq --dataset <dataset-id>
```

默认 `OBJECT_STORE=local`（落盘 `blobs/object-store/`）。

## 首期范围

- Plot Agent、Bulk RNA-Seq 与路线图分析目录全部可提交（占位交付）
- 计费以积分为展示单位（1 积分 = 100 fen）

## 计费

`1 积分 = 100 fen`。算力按核时计积分。
