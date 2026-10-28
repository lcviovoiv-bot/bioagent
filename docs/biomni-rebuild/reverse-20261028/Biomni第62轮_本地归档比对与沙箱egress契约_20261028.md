# Biomni 第62轮深挖：本地归档全量比对 + fast档本质 + 沙箱egress安全契约

> 日期：2026-10-28
> 登录态：`session_id` 仍有效（HTTP 200）
> 数据源：本地归档 `_tmp/auth27/`（完整 REA 逆向 51 轮）+ 仓库 main（56轮）+ 实时 API 二次取证
> 性质：本轮为「证据库盘点 + 补漏」型深挖——梳理本地归档与仓库差异，并从本地归档挖出此前总结完全遗漏的重料

---

## 一、核心结论（本轮 4 个增量）

### 1. 本地归档 = 仓库 main 的严格子集（确定性比对）

对比 `_tmp/auth27/`（本地 clone）与仓库 main：

| 维度 | 本地归档 | 仓库 main | 关系 |
|---|---|---|---|
| 01_报告 | 41 份 | 46 份 | 本地 ⊂ main（缺第52-56轮）|
| 05_源码 | 342 文件 | 427 文件 | 本地 ⊂ main |

**结论**：本地归档**没有任何 main 缺失的独有文件**，是 main 的严格子集。其价值仅在于是**离线可读的本地副本**（免去每次 gh api 调用）。main 是权威最新版（含我合并的第52-56轮）。

> 这一比对澄清了第61轮「本地归档是否有独有证据」的疑问——**没有**。但本地归档的阅读便利性让我本轮挖出了下面几个此前总结完全遗漏的重料。

### 2. oncoanalyser 溯源（补全第61轮）

- `oncoanalyser` = `nf-core/oncoanalyser 3.0.0`，定位 = **Comprehensive cancer genome analysis (WGS/WTS, somatic/germline)**（全面肿瘤基因组分析）。
- 17 节点，核心 = `BWAMEM2_ALIGN` + `PURPLE/LINX 全链`（Hartwig Medical Foundation 套件）。
- 参考库 = `bwamem2 + HMF 资源`（第55轮已记，**未泄露**具体路径）。
- 对照：sarek 3.10.0（bwa+gatk）、raredisease 3.1.2（bwa+gatk+注释）。

### 3. fast 档本质解明（回答第61轮遗留问题）

本地归档 `07_GPU模型沙箱三通道/evidence.json` 里的三档 profile 完整 desc 直接解明 fast 档：

| profile | label | desc | 本质 |
|---|---|---|---|
| standard | Standard | Everyday tasks, **least quota** | 日常任务，最低配额 |
| fast | Fast | **A fast version of Standard**, intermediate quota | Standard 的快速版，中配额 |
| premium | Max | Most capable model, **highest quota** | 最强模型，最高配额 |

**关键**：fast 档**不是独立模型**，而是「Standard 的快速变体」——通过 `override_syntax: ":(effort|speed)-variant"` 实现。即同一底层模型 `fireworks/glm-5p3`，fast 档用 `:speed` 变体（降低 effort/推理深度换速度），standard 用 `:effort` 变体。这彻底解释了为何 fast 档没有专属 `fast-profile-model` flag——因为它复用 standard 的模型 + speed 覆盖。

### 4. 沙箱 egress 安全契约（第30轮重料，此前总结完全遗漏）

本地归档 `09_沙箱安全与逃逸面/沙箱安全与逃逸面_第30轮静态_20261020.md` 含完整的沙箱外联安全契约：

**① egress 外联过滤（防数据外泄/SSRF 的关键开关）**：
- 读取端点：`GET /v2/organizations/{org_id}` → `settings` 四字段：
  - `allowed_egress_domains`（白名单）、`allow_all_egress`（全开）、`restricted_egress_domains`（黑名单）、`restricted_session_egress_enabled`（受限会话）
- 更新端点：`PUT /v2/organizations/{org_id}`，需 admin/owner 角色（403 "Admin or owner role required"）
- 三模式：白名单 / 全开 / 黑名单 + 受限会话

**② Grafana 沙箱监控**：每个沙箱有独立 Grafana dashboard（`dashboard_url` + `sandbox_ids`），`sandbox_awakened_at` 记录唤醒时间。

**③ 休眠机制**：**4320000ms = 72 分钟**无活动 → 沙箱自动休眠（资源回收 + 攻击面收缩）。

**④ 实时验证（本轮）**：`GET /v2/organizations/0723b32a...` 返回 `settings = {}`（空对象）——确认 egress 字段在 schema 中存在，但 **Free 个人账户未启用任何外联限制**（默认全开）。

---

## 二、模型家族完整清单（本地归档补全，比第58轮更精确）

`evidence.json` 里的 `model_routing.families` 给出**精确的家族目录**（32 个模型）：

- **claude**（10）：opus-4-5-20251101 / opus-4-6 / opus-4-7 / opus-4-8 / opus-5 / opus-5-5 / sonnet-4-5-20250929 / sonnet-4-6 / sonnet-5 / sonnet-5-5
- **gpt**（16）：5.2 / 5.4 / 5.5 / 5.6 / 6-astra / 6-astra-max / 6-astra-medium / 6-astra-high-ultrafast / 6-sol / 6-sol-max / 6.1-sol / 6.1-sol-1m / 6.1-sol-high / 6.1-sol-high-1m / 6.1-sol-high-ultrafast
- **gemini**（4）：3-pro-preview / 3.1-pro-preview / 3-flash / 3-flash-preview
- **deepseek**（2）：v4-pro / v4p1-flash

> 注：这是「家族目录」（平台认识的完整模型命名空间），与第58轮的 121 个 `disabled_models`（含 region 维度）是不同视角。家族目录揭示了 GPT 的 `-astra`/`-sol` 双系 + 多 effort 变体（`-max`/`-medium`/`-high-ultrafast`/`-1m`），以及 `dev_model: "phylo-dev-model"`（平台自研开发模型）。

**附：GPU 机器配额**（`machine_limits`）：max_machines=2、max_cpu_cores_per_machine=8、max_memory_gb_per_machine=32。

---

## 三、本轮 vs 前几轮关系

- 第61轮：坐实索引边界 + 发现模型路由 8 天演进。
- **第62轮（本轮）**：① 确定本地归档=main 子集（澄清疑问）；② 补全 oncoanalyser 溯源；③ **解明 fast 档本质**（`:(effort|speed)-variant` 覆盖语法）；④ **挖出沙箱 egress 安全契约 + Grafana 监控**（第30轮重料，此前总结遗漏）。

---

## 四、证据落盘

- 本地归档：`_tmp/auth27/.../07_GPU模型沙箱三通道/evidence.json`（三档 desc + 32 模型家族 + GPU 配额）
- 本地归档：`_tmp/auth27/.../09_沙箱安全与逃逸面/沙箱安全与逃逸面_第30轮静态_20261020.md`（egress 契约 + Grafana + 休眠）
- 实时：`/v2/organizations/{org_id}` 返回 `settings={}`（egress 未启用实证）

---

## 五、下一步（第63轮候选）

1. **egress 白名单实测**：`PUT /v2/organizations/{org_id}` 尝试配置 egress 字段，验证 403 权限边界（Free 账户是否 owner）。
2. **`phylo-dev-model` 溯源**：本地归档 `evidence.json` 里的 `dev_model: "phylo-dev-model"` 是否在实时 model-profiles 里出现。
3. **Grafana dashboard_url 实测**：从 agent 会话对象取真实 `dashboard_url` 格式。
4. **32 模型家族 vs 实时 121 disabled_models 交叉**：家族目录中哪些在实时被 region 禁用。
