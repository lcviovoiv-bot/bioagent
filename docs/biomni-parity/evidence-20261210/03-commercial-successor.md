# 03 · 承接方：Biomni Lab（phylo.bio）

## 为什么这一层必须挖

站点公告把用户导向 `http://biomni.phylo.bio`，并称其为「独立商业实体 Biomni Lab」。如果 parity 的对齐目标是「上游的网页产品」，那这个域名才是当前的真身，而不是已退役的 stanford 实例。

## 一手实测（我自己打到的）

| 探测 | 结果 | 说明 |
|---|---|---|
| `GET https://biomni.phylo.bio/` | 200，131 KB HTML，SSR 后正文只有 `Biomni Lab` | Next.js，内容全在 client chunk，未登录看不到产品 |
| 渲染 `/` | 200，标题 `Sign in`，正文 118 字符 | 根路径即登录墙：Email / Continue with Google |
| `/pricing` `/docs` `/signup` `/terms` `/privacy` | 404 → 全部 302 到 `signin.phylo.bio` | 商业站点的公开面只有登录页 |
| `robots.txt` | `Disallow: /api/` + sitemap | 明确把 `/api/` 划为不可抓 |
| 登录跳转 URL | `signin.phylo.bio/?client_id=client_01KEFGHEBJP3XMFBQ0TR34DW77&redirect_uri=https://api.phylo.bio/v2/auth/workos/callback` | **WorkOS** 身份服务 + `api.phylo.bio/**v2**` |
| `GET https://api.phylo.bio/v2/` | 404 `{"detail":"Not Found","status_code":404,"request_id":"..."}` | FastAPI 风格，API 活着但无公开根 |
| `/v2/openapi.json` `/v2/docs` `/openapi.json` `/docs` `/health` `/version` | 全部 404 | **无公开 API 文档**，层 2 到此为止 |

**结论（可复算）**：商业产品是 **WorkOS SSO + FastAPI 风格 v2 API + Next.js 前台**，全量鉴权，公开面仅登录页；不存在可白盒分析的公开接口或文档。

## 定价（一手，取自 `phylo.bio/pricing` 原文）

| 档位 | 价格 | 关键差异 |
|---|---|---|
| Free | $0 | 无需信用卡、私有工作区、产出 IP 归用户、支持并发任务、支持 HPC CPU & GPU 作业 |
| Pro | $100/mo（`.edu` 邮箱 $50/mo） | 每日用量 10× Free、更多并发、更高算力与内存、HPC 优先排队 |
| Team | $100/seat/mo（原价 $120） | 增加集中管理台与账单、成员管理；**协作功能标注 "coming soon"** |
| Enterprise | 定制 | 接入内部数据/工具/流程、不限用量、多租户/单租户/客户自有 VPC、SSO + RBAC、白手套支持 |

注意两处「未完成」信号：Team 的协作功能是 coming soon，Pro 的增量能力写的是 "More coming soon!" —— 付费档位的能力边界尚未定型。

## 二手信息（已标注，未经我一手核实）

以下来自公开报道/厂商文案，**我没有独立验证**，只用于理解定位，不作为结论：

- 2026-02-03 官宣成立，种子轮 1,350 万美元，a16z 与 Menlo Ventures 的 Anthology Fund（与 Anthropic 联手）联合领投；总部南旧金山；CEO Kexin Huang，科学联合创始人含 Jure Leskovec
- 论文由 bioRxiv 预印本（2025-06-02）转为 *Science* 正式发表（2026-07，393(6813) eadz4351）
- 平台自述规模从开源版「150 tools / 59 DB / 105 software」升级为 **300+ databases/tools/software**，含 Consensus、COSMIC、Addgene、GeneCards 等专有源
- 产品增量时间线（报道口径）：2026-09 Target Atlas 靶点优先级 → 2026-10 Pipelines（Nextflow：RNA-seq / 单细胞 / 变异检出）→ 2026-11 小分子化学能力 + Adaptive 模型选择 → 2026-11-24 Biomni Swarm Beta（单目标最多 1,000 agent，同时并行 10 个）
- 客户：Ono Pharmaceutical（2026-07-28）、Chugai（2026-08-04）、Bayer（2026-10-22）
- 合规：ISO/IEC 27001:2022、SOC 2 Type 2（厂商自述）

## 三种「Biomni」必须分开记账

| 形态 | 载体 | 版本状态 | 可核对性 |
|---|---|---|---|
| 开源代码库 | `snap-stanford/Biomni`, Apache-2.0 | `version.py` = 0.0.8；main 有 24 个未发布提交 | **完全可核对**（源码级） |
| 学术托管实例 | `biomni.stanford.edu` | 2026-03-06 退役 | 仅剩公告与静态页 |
| 商业产品 | `biomni.phylo.bio`（Biomni Lab / Phylo, Inc.） | 持续迭代，无公开版本号 | **不可核对**（全鉴权 + 无公开 API 文档） |

## 对 parity 的直接含义

1. **「对齐上游网页产品」已无法通过公开取证完成**：商业侧全鉴权、无 OpenAPI、`/api/` 被 robots 禁止抓取。任何声称「Biomni Lab 是怎么实现的」的结论都只能是推测，不能进结论区。
2. **可对齐的只有开源代码库**：224 个工具、4 类资源、11GB 数据湖、Apache-2.0。这是唯一有源码级证据的基线。
3. **能力差距要显式承认**：商业版宣称 300+ 资源、Pipelines、Target Atlas、Swarm 多 agent —— 这些**在开源仓库里没有对应实现**（main 分支无 swarm / pipeline 相关模块）。若 BioGenius 以「还原 upstream」为目标，需要先定基线是「开源版」还是「商业版」；两者不可混为一谈。
4. **许可证风险点已经具体化**：开源版 README 明确「Biomni 本体 Apache 2.0，但部分集成工具/数据库/软件带更严格的商业许可」，且 `commercial_mode` 提供了开关与 know_how 过滤机制。做商业产品必须逐项过一遍 `license_info.md`。
