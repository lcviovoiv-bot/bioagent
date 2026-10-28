# Biomni 第 60 轮：全流水线镜像复用分析 + feedback schema 还原 + 三档 profile 模型路由（2026-10-28）

> 平台：biomni.phylo.bio（API 基址 https://api.phylo.bio，X-Platform: web）
> 方法：复用授权登录态，交叉分析 10 条流水线 DAG + nf-core-index + flags + model-profiles，还原 feedback schema
> 承接：第 59 轮（rnaseq 三级映射）
> 归档：`_tmp/r58/`（复用第58轮快照，本轮无新文件下载）

---

## 一、本轮定位：三个遗留问题的收束

1. 其余 9 条流水线的镜像使用情况（第59轮只做了 rnaseq）
2. `/v2/feedback` POST schema 完整还原（第58轮只看到 422 缺字段）
3. 三档 profile 的实际底层模型路由（第58轮只看到 locked 模型清单）

---

## 二、核心成果一：全流水线镜像复用分析（修正第59轮结论）

### 2.1 9 条非 rnaseq 流水线的镜像类型分布

| 流水线 | 节点数 | 匹配 nf-core | 镜像类型分布 |
|---|---|---|---|
| fetchngs | 7 | 2 | 大部分未匹配（平台自定义/子工作流） |
| sarek | 23 | 11 | Wave 社区 9 + biocontainers 1 + **私有 mirror 1** |
| scrnaseq | 7 | 3 | 分散 |
| chipseq | 17 | 15 | biocontainers 7 + Wave 社区 8 |
| atacseq | 18 | 15 | biocontainers 9 + Wave 社区 6 |
| methylseq | 9 | 9 | Wave 社区 7 + **私有 mirror 1** |
| nanoseq | 7 | 7 | biocontainers 3 + Wave 2 + **私有 mirror 2** |
| raredisease | 13 | 5 | 大量未匹配 |
| oncoanalyser | 17 | 1 | 大量未匹配 |

### 2.2 关键发现：`htslib_samtools` 私有镜像是**跨流水线共享**的

上一轮（第59轮）结论「私有化仅限 rnaseq」需要**修正**。实际分析发现：

**`htslib_samtools:1.24--d697cfb9`（第57轮解出的 16 个私有镜像之一）被 4 条流水线共享**：
- rnaseq（SAMTOOLS_SORT/INDEX）
- methylseq（SAMTOOLS_SORT）
- nanoseq（SAMTOOLS_SORT/INDEX）
- sarek（SAMTOOLS_STATS）

其余 15 个私有镜像中，只有 3 个在 DAG 里被直接引用（`coreutils_grep_gzip_lbzip2_pruned`、`htslib_samtools_star_gawk`、`rseqc_r-base`，都在 rnaseq 内），12 个覆盖的是 rnaseq 的次级模块（bbmap/bowtie2/hisat2/rsem/kraken2/umi-tools 等），这些模块在简化 DAG（18 节点）里不出现，但实际运行时会调用。

### 2.3 架构结论（深化第59轮）

```
DAG（顶层流程视图）= 简化骨架（rnaseq 只画 18 个关键节点）
镜像替换表（底层模块全集）= 运行时全部 141 个模块
```

两者**不在同一粒度**：
- DAG 是给用户看的「流程骨架」
- 替换表是运行时「全模块镜像清单」
- `htslib_samtools` 是**唯一跨流水线复用的私有镜像**（samtools 是所有 NGS 流水线的基础工具，平台私有化一次、全平台复用）

---

## 三、核心成果二：`/v2/feedback` POST schema 完整还原

从第58轮的 422「缺 message_id + feedback_type」，本轮通过枚举探测**完整还原了 schema**：

```json
{
  "message_id": "string（必填，agent 消息 ID）",
  "feedback_type": "enum（必填）：thumbs_up | thumbs_down",
  "rating": "int（可选）",
  "comment": "string（可选）"
}
```

**还原过程证据**：
1. 第58轮：POST `{}` → 422「Field required: message_id, feedback_type」。
2. 本轮：枚举探测 12 个候选 `feedback_type`，只有 `thumbs_up` / `thumbs_down` 通过 Pydantic 校验（其余 10 个报「feedback_type 枚举错误」）。
3. 通过校验后进入「Message not found」阶段（404），证明 `message_id` 会做真实消息存在性校验。
4. 附加 `rating`/`comment` 字段未报额外字段错误（被接受）。

**结论**：`/v2/feedback` 是**用户对 agent 消息的点赞/点踩反馈**端点，POST-only（GET 405），无 list/history 端点。

---

## 四、核心成果三：三档 profile 底层模型路由（flags 直接泄露）

第58轮从 model-profiles 看到的是 **8 个 locked 可选模型**（gpt-6-astra、claude-opus-5-5 等付费解锁）。本轮从 `/v2/flags` 挖出了**实际默认路由的模型**：

| flag 键 | 值 | 含义 |
|---|---|---|
| `standard-profile-model` | **`fireworks/glm-5p3-flash-high`** | 标准档（默认）实际用 GLM 5.3 Flash High |
| `max-profile-model` | **`fireworks/kimi-k3-max`** | Max 档实际用 Kimi K3 Max |
| `show_glm` | True | 前端显示 GLM 选项 |
| `show_glm_flash` | True | 前端显示 GLM Flash 选项 |
| `model_region_enforcement` | True | 地区模型强制开关（呼应 121 个 disabled_models） |

**三档 profile 模型路由（还原）**：

| profile | label | 实际底层模型（flags） |
|---|---|---|
| standard | Standard（默认） | `fireworks/glm-5p3-flash-high` |
| fast | Fast | 未在 flags 有专属字段（推测用 GLM Flash 不带 `-high`，更快更低档） |
| premium | Max | `fireworks/kimi-k3-max` |

**关键洞察（修正第58轮）**：
1. **免费档（standard/fast/max）全部走 Fireworks 国产开源模型**（GLM 5.3 / Kimi K3），`model_family: open_source` 印证。
2. 第58轮的 **8 个 locked 模型**（gpt-6-astra、claude-opus-5-5 等）是**付费解锁的「高级可选模型」**，与「当前档位默认模型」是**两个不同维度**。
3. `model_region_enforcement: True` + 121 个 disabled_models 说明：Claude/GPT 前沿模型对 Asia/Shanghai 地区禁用，平台用 Fireworks 的国产模型（GLM/Kimi）作为免费档兜底。

---

## 五、结论

1. **修正第59轮结论**：`htslib_samtools` 私有镜像是跨流水线共享的（rnaseq + methylseq + nanoseq + sarek），不是「仅限 rnaseq」。
2. **DAG 与替换表粒度不同**：DAG 是顶层骨架（rnaseq 18 节点），替换表是运行时全模块（141 个）。
3. **feedback schema 完整还原**：`{message_id, feedback_type: thumbs_up|thumbs_down, [rating], [comment]}`，用户对消息的点赞/点踩。
4. **三档 profile 模型路由**：standard→GLM 5.3 Flash High、max→Kimi K3 Max（都是 Fireworks 国产开源模型）；locked 模型（GPT-6/Claude 5.5）是付费解锁的独立维度。

**第 60 轮落盘证据**：复用 `_tmp/r58/` 快照（pipelines_catalog / nf-core-index / flags / model_profiles），本轮无新文件下载。

---

## 六、下一步（第61轮候选方向）

1. **实测发送一次 feedback**（需要真实 agent 会话的 message_id，可经 agent 交互获取）。
2. **探测 fast 档的确切模型名**（可能经 agent 创建请求体或前端 bundle 透出）。
3. **其余流水线（sarek/oncoanalyser 等）的「未匹配节点」归类**——判断是 subworkflow 还是平台自定义节点。
