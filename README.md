# 智生云算（智生 Agent）

一站式 AI 驱动的自动化生信分析平台。用户与 **智生** 对话、上传数据、确认分析计划后，积分预冻结并调度计算（首期 Local/Mock；天河新一代 `yhbatch` 模板见 `pipelines/submit_rna_seq.yhbatch.sh`）。

## 当前状态（2026-11-17）

| 层 | 结论 |
|---|---|
| 生产 | **两台不同版本**：腾讯云 `1.117.65.211` = `2d6ae02e`（13:32 上线，`/api/plans` 全 404）；GCP `35.201.147.195` = `f940dc607`（未升级，仍写 plan）。上午的升级记录见 [`docs/releases/20261117-ALL-SERVERS-UPGRADE.md`](docs/releases/20261117-ALL-SERVERS-UPGRADE.md) |
| 代码 | `main` 已合入 PR #666（合并提交 `2d6ae02e`）：计划层从代码中清除（100 文件 +2356/−8490），CI 六项全绿；腾讯云已同步，GCP 落后整个 PR #666 批次 |
| A1 执行 | 零 plan 直接提交 run 已在生产实测通过；腾讯云的对话起草已切到 run（`/api/plans` 404），GCP 仍写 `AnalysisPlan`；见 [`docs/a1-execution-status-20261117.md`](docs/a1-execution-status-20261117.md) |
| 待办 | ① GCP 拉到 `2d6ae02e`（库结构只能用 `scripts/align-sqlite-additive.py` 补）；② S4 删 `AnalysisPlan` 存储，sqlite 外键约束要求 `Job` 整表重建 |

判据提醒：沙箱 `bound=0` 是 `9750a78f8` 之后的设计行为，**不再用 `bound=52` 判断 M5 是否生效**。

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
- `/` 是登录页。登录后进入 `/new`（工作台壳）。旧的三栏工作台没有页面入口
- 钱包 `/wallet`（微信 / 支付宝 / 企微 / 云闪付沙箱）· 开票 `/invoices` · 运维 `/ops`
- BioAgent 网关：`npm run biogenius:gateway`（`:43128`，缺 venv 时会自动创建并装依赖）；对话里 ChIP / 单细胞 / Hi-C 走 Plan Agent
- **系统依赖**：Debian/Ubuntu 需 `python3-venv`（或 `python3.12-venv`），否则 `python3 -m venv` 失败 → 网关起不来 → `fetch failed`。安装：`sudo apt install python3.12-venv`
- 网关是常驻 **uvicorn** 进程，**不能**跑在 Vercel Serverless 上；本地 / 桌面演示 / 自管 VM 另开终端跑上述命令。Next 通过 `BIOGENIUS_GATEWAY`（默认 `http://127.0.0.1:43128`）调用 `/health`、`/plan`、`/execute`
- 腾讯云上由 `biogenius-gateway.service` 拉起，只监听 `127.0.0.1:43128`（unit 写死，不要改成 `0.0.0.0`）。`BIOGENIUS_WORK_DIR_ROOTS` 必须是 `/opt/biogenius/app/blobs`，Windows 路径会让所有作业失败。见 [`deploy/tencent-cloud/README.md`](deploy/tencent-cloud/README.md)
- `biogenius-v1` 确认前必须先 `/plan`。`useDemoData=true` 时用 Class-1 template PLAN（无 LLM）；生产路径仍需 `DEEPSEEK_API_KEY` / `LLM_API_KEY`

在旧审批路径中，计划确认前不会冻结积分。旧冻结账单的结算额为实际费用与冻结额的较小值，剩余冻结退回可用余额。短路径在适配器进入终态时经 `closeJobBill` 结算。复杂编排作业进入完成、失败或取消状态后，由 `syncJob` 调用 `finalizeTerminalJob` 再进入同一结算路径。欠费熔断也只结算冻结额。Biomni 用量门按用量结算。

## Go 控制面

Go 控制面在 [`control/`](control/)（Postgres）：鉴权与会话、钱包预冻结 / 结算 / 熔断、Mock HPC 作业、`bgctl`。默认 `:18080`。演示手机号 `13800138000` / 密码 `demo1234`（初始 20000 fen，与 Prisma 种子相同）。说明见 [`control/README.md`](control/README.md)。

Next 默认仍用 Prisma 处理登录、钱包、作业和计划确认。`BIOGENIUS_CONTROL_PROXY=1` 时，登录、钱包、以及没有本地任务记录的作业接口改走 `biogeniusd`（`BIOGENIUS_CONTROL_URL`，默认 `http://127.0.0.1:18080`）。计划批准仍在 Next 提交（tianhe-yh / hpc-agent / mock / biogenius sidecar），积分预冻结和任务结束时的结算 / 熔断记在 Go。切换该开关后如果会话 cookie 换了签发方，重新登录一次；余额在 Go。充值入账和运维调账也进 Go。渠道回调成功后按 `payment:<订单号>` 只入账一次，Prisma 订单记下 `controlCreditStatus`；`GET /api/ops/payments/reconciliation` 对照这笔订单和 Go 流水。收银台仍在 Next。两边的会话 cookie 都叫 `zs_session`；代理转发 `Cookie` 和 `Set-Cookie`，并在没有 cookie 时按 Next 的顺序用 `X-Auth-Token` 或 `Authorization: Bearer` 补上。登录 JSON 会带上从 cookie 取出的 `token`，现有登录页才能 `saveSession`。支付下单、聊天、计划起草、发票、短信验证码和 Python 网关继续走 Next。和 `biogeniusd` 一起跑的步骤在 [`control/README.md`](control/README.md)。

充值会写入 `RechargeOrder`（与钱包分账同一笔流水）。可对已完成充值订单申请增值税发票；运维在 `/ops` 手工回填发票号码后标记已开票。

## 数据接入

| 场景 | 做法 |
|------|------|
| **最优**：数据已在 Server/超算 | CLI / 工作台 **登记绝对路径**（`hpc:///...`），不搬字节，任务就近读 |
| **网页**：按体积自动分流 | ≤50MB 直传；50MB–5GB 分片（8MB）；>5GB 对象存储多分片（64MB，上限 50GB） |
| **兜底**：必须进平台对象存储 | `biogenius sync` 流式直传（不经网页表单、不经 Next 内存） |

网页支持拖拽、多选与「打开文件夹」。把文件直接拖到**中间对话栏**松手即上传（等价于右侧文件面板），上传后只弹提示、不往对话里插消息。上传表格后会自动体检（counts / metadata / DEG）。

可读正文的文件（PDF / Word / Excel / PPT）上传后，智生可用只读工具 `read_uploaded_pdf` / `read_uploaded_document` 读取原文再回答，不会凭记忆猜测内容：

| 类型 | 扩展名 | 抽取结果 |
| --- | --- | --- |
| 文献 PDF | `.pdf` | 正文文本（默认前 60 页 / 40k 字符） |
| Word | `.docx` | 正文段落 |
| Excel | `.xlsx` | 各工作表表头 + 数据行（TSV） |
| PowerPoint | `.pptx` | 按页标题/正文 + 讲者备注 |

只收 OOXML。旧版二进制 `.doc` / `.xls` / `.ppt` 会被明确拒绝（另存为新格式即可）。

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

## 生产短信验证码

注册、验证码登录和找回密码通过手机号验证码校验。账号密码登录只校验手机号和密码，不要求短信验证码。生产环境使用腾讯云短信直连：

```env
SMS_SANDBOX=0
SMS_REQUIRED=1
SMS_PROVIDER=tencent
SMS_TENCENT_SECRET_ID=...
SMS_TENCENT_SECRET_KEY=...
SMS_TENCENT_SDK_APP_ID=...
SMS_TENCENT_SIGN_NAME=智生云算
SMS_TENCENT_TEMPLATE_REGISTER=模板ID
SMS_TENCENT_TEMPLATE_LOGIN=模板ID
SMS_TENCENT_TEMPLATE_RESET_PASSWORD=模板ID
SMS_TENCENT_REGION=ap-guangzhou
```

开通前提，缺一项都发不出去：

1. 短信签名审核通过，并且运营商报备完成、控制台状态为可用。国内签名报备一般需要 7–10 个工作日，报备中发送会直接失败。
2. 注册、登录、找回密码三个模板审核通过。
3. 云 API 密钥具备 `sms:SendSms` 权限，且与短信应用属于同一主账号。
4. `SMS_TENCENT_SDK_APP_ID` 取自短信控制台「应用管理」。

切换前后各跑一次预检，它会核对开关、凭据、签名状态和三个模板，并给出能否切换的结论：

```bash
npx tsx scripts/sms-preflight.ts
# 通道判定就绪后，可再发一条真实短信验证
npx tsx scripts/sms-preflight.ts --send 13800138000
```

只有预检退出码为 0，才在生产机把 `SMS_REQUIRED` 设为 `1` 并重启 `biogenius`。生产环境的 `SMS_SANDBOX` 必须一直是 `0`。

本地开发可以保持 `SMS_SANDBOX=1`（或 `SMS_PROVIDER=sandbox`）：接口会把验证码返回给页面，方便联调。腾讯云生产机不能这样。沙箱把验证码写进 API 响应，找回密码即可接管账号。

凭据还没配上时，生产机用下面这组过渡值。注册和重置密码会去调腾讯云、发现通道不完整，返回 503，响应里没有验证码。账号密码登录不需要短信验证码。`SMS_REQUIRED=0` 会跳过验证码登录的短信校验；注册和重置密码仍然要验证码：

```env
SMS_SANDBOX=0
SMS_PROVIDER=tencent
SMS_REQUIRED=0
```

预检通过、签名和三个模板可用之后，把 `SMS_REQUIRED` 改为 `1`。网关 unit、作业目录、支付沙箱和 `DATABASE_URL` 的生产清单在 [`deploy/tencent-cloud/README.md`](deploy/tencent-cloud/README.md)。

密钥只放在云服务器环境变量或密钥管理器中，不要写入 `.env.example`、Git 或聊天记录；一旦出现在聊天记录或工单里，应立即在腾讯云轮换。
