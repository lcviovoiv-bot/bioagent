# phylo.bio/blog 全量清单与能力面盘点（2026-11-25）

抓取方式：Sanity 数据集 **公开可读**，不需要 token。

```
https://68oocy6x.api.sanity.io/v2021-10-21/data/query/production
  ?query=*[_type=="post"]{title,"slug":slug.current,_createdAt,_updatedAt,"hasBody":defined(body)}
```

返回 28 篇（`evidence-20261125/blog-inventory.json`）。这比逐页抓 HTML 稳：**`_createdAt` / `_updatedAt` 就是增量判据**，以后「今天有增量吗」先看这张表，再看 app chunk 哈希。

---

## 一、28 篇按时间

| 日期 | slug | 类型 |
|---|---|---|
| 2026-11-24 | biomni-agent-swarm | **能力**（Swarm beta）→ `DEEP-DIVE-20261125-swarm.md` |
| 2026-11-19 | decoding-neural-crest-grammar | 案例（agent 协作做发育生物学） |
| 2026-11-15 | biomni-for-chemistry | **能力**（化学三层）→ `DEEP-DIVE-20261125-chemistry.md` |
| 2026-11-05 | biomni-lab-api | **能力**（对外 API beta） |
| 2026-10-22 | bayer-partnership | 合作 |
| 2026-10-19 | pipelines | **能力**（Pipelines） |
| 2026-09-29 | target-atlas-mjff | **能力/应用**（Target Atlas） |
| 2026-08-04 | chugai-partnership | 合作 |
| 2026-07-30 | biomni-tuso | **能力**（自主训模型） |
| 2026-07-28 | ono-partnership | 合作 |
| 2026-06-30 | drugdiscoverybench | 评测 |
| 2026-06-25 | biomni-everywhere | **能力**（MCP + Desktop + Mobile） |
| 2026-06-23 | bionemo | 集成（NVIDIA BioNeMo） |
| 2026-06-16 | boltz-partnership | 集成（Boltz） |
| 2026-05-27 | biohub-partnership | 集成（ESMC-6B / ESMFold2） |
| 2026-05-12 | zs-partnership | 合作 |
| 2026-05-06 | turning-uk-biobank-… | 案例 |
| 2026-04-30 | agent-managed-sandboxes-for-scientific-workloads | **能力**（沙箱） |
| 2026-04-21 | biomni-lab-x-genecards-… | 集成（GeneCards） |
| 2026-04-16 | ai-agents-build-ai-biology-models | 案例 |
| 2026-04-10 | company-fundraising-announcement | 公司 |
| 2026-04-10 | academic-lab-program | 商业 |
| 2026-04-10 | cross-species-validation | 案例 |
| 2026-04-02 | the-integrated-biology-environment-… | 产品叙事 |
| 2026-03-22 | scaling-agentic-clinical | 案例 |
| 2026-03-22 | evaluating-ai-agents-in-biology | 评测 |
| 2026-03-18 | how-the-biomni-agent-uses-high-performance-computing-for-biology | **能力**（HPC 体系） |
| 2026-03-18 | ginkgo-biomni-lab-… | 案例 |

## 二、能力面盘点（只列需要跟的）

| 能力 | 上游形态 | 我方状态 | 备注 |
|---|---|---|---|
| Swarm（11-24） | 多 agent 编排 + plan 批准 + 三只读端点 | 零实现 | 见 Swarm 深挖；先做调度再做 UI |
| 化学三层（11-15） | 结构渲染 + Ketcher + HPC 化学工具 + 22 技能 | UI 全缺 / 工具被契约挡 / 技能有正文 | CH-1..CH-6 |
| 对外 API（11-05，beta） | Pro 用户用自己的 key 跑 agent | 只有 `src/app/api/v1/{projects,experimental/{files,skills,tasks}}` | 与上游「Beta API + OpenAPI」不同形；未做口径核对 |
| MCP（06-25） | `Biomni MCP` 让 Claude/Codex 调 IBE | 有 `mcp-pipeline.ts`/`mcp-security.ts`，但**无 MCP server 端点** | 值得单开一轮 |
| Desktop / Mobile（06-25） | macOS 桌面读写本地文件；iOS 远端推进任务 | 无 | 明确不在当前范围 |
| Pipelines（10-19） | 预置多步流水线 | 有 `src/lib/pipelines/*`（含 real runners） | 已覆盖，需按上游目录再核 |
| Target Atlas（09-29） | 疾病证据层应用 | 有 `data/atlas`、`Target Atlas` 页面 | 已覆盖 |
| HPC 体系（03-18） | 66 个 `hpcToolId` 容器工具 | 无 `hpcToolId` 概念；契约明文不复刻 GPU | 与化学 CH-4 同一个坎 |
| 沙箱（04-30） | agent 自管沙箱生命周期 | 有 `a1_docker_*` 一整套 + `worker-tools` 镜像 | 形态接近，未逐条比 |

## 三、结论

1. **11 月只有 4 篇**：Swarm / neural-crest(案例) / chemistry / API。真正的新能力是 Swarm 与 chemistry，API 是既有能力的对外包装。
2. 3–10 月的多数是合作与案例；其中 **MCP 与 HPC 体系**是两条没跟过的能力线。
3. 以后增量巡检顺序：Sanity 清单 `_updatedAt` → app chunk 哈希 → 只在有变化时才抓 HTML/截图。
