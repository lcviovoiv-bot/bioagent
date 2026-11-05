# Atlas 数据来源授权、评分方法与结构化证据

面向 `Target Atlas`（靶点图谱）与 `MJFF T2T Parkinson's Atlas` 两个应用。本文件说明
三件事如何接入、如何验证，以及哪些结论**仍然不由系统给出**。

## 1. 参考实现做了什么

参考产品（biomni 的 Target Atlas / MJFF T2T）在界面上给出三层信息：

| 层 | 参考表现 | 我们的对应实现 |
| --- | --- | --- |
| 数据来源 | 页头 beta 声明「Data are sourced and reviewed using AI agents, with expert input. Errors may remain.」，靶点详情内每条结论附 Kuhn et al., 2010 一类文献条目 | `dataset.attribution` / `licenseRef` / `rightsHolder` + 每条证据的 `citationIds` → `citations.locator` |
| 评分方法 | `Weighted avg.` 列 + Column Weights 面板：每个列 0–2 权重（默认 1，个别 0.33），另有 Genetics / Literature / Expression / Clinical 的 pillar multiplier（0–2，步长 0.05） | `method.aggregation = weighted_mean`、`dimensions[].weight`（0–2）、`missingPolicy`、可复现的 `methodDigest`；界面权重滑块仅作 what-if，不改变已发布分数 |
| 结构化证据 | 靶点详情按 GEN / EX / RP / CX / CL / LR / SF / GO 分栏，正文 + 参考文献 + 缺口 | `evidence[]` 绑定 `targetId` + `dimensionId`，含 `assertion`、`citationIds`、`gaps`、`confidence`；接口按靶点返回，界面按维度列展开 |

参考产品把「来源」写在文案里。我们额外把授权做成**可机器校验**的对象，因为这正是此前
「尚未接入和验证」的缺口。

## 2. 三层接入点

### 2.1 证据合约 v2（`src/lib/atlas/evidence-contract.ts`）

`schemaVersion: 2` 在 v1 基础上增加：

- `dataset.attribution` / `dataset.termsRef`：展示用归属声明与许可条款定位符；
- `authorization`：授权引用（编号、主体、用途、范围、起止时间），只是引用，**不是**授权本身；
- `targets[]`：每个靶点在各维度上的 0–1 取值（`null` 表示缺失）；
- `method.aggregation` / `normalization` / `missingPolicy`：显式声明聚合方式；
- `evidence[].targetId` / `dimensionId` / `confidence`：证据可定位到靶点与维度。

结构校验只回答「形状是否完整、引用是否闭合」，不回答「是否有权发布」。

### 2.2 数据来源授权（`src/lib/atlas/authorization.ts`）

授权是独立文件 `atlas-grant.json`，与数据集同目录但**分别**被部署配置钉住 sha256：

```
signature = HMAC-SHA256(BIOMNI_ATLAS_GRANT_KEY, canonicalJson(grant))
grant = { grantId, principal, datasetSha256, purpose, scopes[], issuedAt, expiresAt, revokedAt, issuedBy }
```

服务端在返回任何数据前依次校验：文件哈希与钉住值一致 → 签名有效 → 未过期/未撤销 →
主体等于 appId → `datasetSha256` 等于**数据集文件字节哈希** → 用途匹配 → 范围齐全。
任一项失败返回 `unavailable` 与稳定原因码，不返回数据、不返回部分数据。

这解决的是「数据文件不能自己声明自己有权利」：改数据集必须同时换钉住值与签名，改签名需要
部署侧密钥，而密钥不在数据目录里。

### 2.3 评分方法（`src/lib/atlas/scoring.ts`）

```
score(t) = Σ w_d · v_d  /  Σ w_d        （d 取该靶点有值的维度）
```

- `missingPolicy = exclude_missing`：缺失维度不进分母（与参考产品「缺列不加分也不扣分」一致）；
- `missingPolicy = zero_fill`：缺失按 0 计入分母；
- 全维度缺失 → `score = null`，排序中排在末尾且不带名次，不伪装成 0 分；
- 权重必须在 0–2、总和为正，否则整个方法判为无效并停止展示；
- `methodDigest = sha256(canonicalJson({ method, dimensions, targets }))`，把「方法 + 输入值」
  一起钉住；界面上的权重滑块只是 what-if，会明确提示「不是已发布方法」。

## 3. 运行与验证

### 3.1 校验数据集并签发授权

```bash
# 1) 计算钉住值
npm run atlas:grant -- digest --dir /opt/biogenius/atlas/target-atlas

# 2) 用部署密钥签发（写入同目录 atlas-grant.json，权限 0600）
export BIOMNI_ATLAS_GRANT_KEY=<64 hex>
npm run atlas:grant -- issue --dir /opt/biogenius/atlas/target-atlas \
  --app target-atlas --purpose public_display --days 180 --issuer legal-review

# 3) 复跑一次服务端同款校验
npm run atlas:grant -- verify --dir /opt/biogenius/atlas/target-atlas
```

`issue` 会直接打印需要写入部署环境的四个变量（`*_DATA_ROOT_<APP>`、`*_DATA_SHA256_<APP>`、
`*_GRANT_SHA256_<APP>`、`*_GRANT_KEY`）。钉住值必须由部署侧独立写入，不能从被校验文件
反推后自动接受。

### 3.2 离线整链验证

`tests/atlas-serve.test.ts` 用真实文件走完整链路：签发 → 校验 → 评分 → 生成带来源链的
payload；并覆盖用途不符、授权缺失、撤销、换密钥伪造、数据集被改动、未配置六种失败路径。
`tests/atlas-contract-v2.test.ts` 覆盖引用悬空、重复靶点、越界取值、权重非法、维度全空。
`tests/atlas-scoring.test.ts` 覆盖分母口径、缺失处理、并列名次与权重重排。
`tests/atlas-view.test.tsx` 覆盖渲染与状态码文案。

### 3.3 合成演示数据

`data/atlas/demo/{target-atlas,mjff}/atlas-evidence.json` 是**合成**数据（靶点 `SYN-###`，
断言文案自带「演示用」），只用于验证链路。它声明 `purpose = internal_validation`，
因此只能在 `BIOMNI_ATLAS_APP_MODE=demo` 且请求者在 `BIOMNI_ATLAS_DEMO_USER_IDS` 中时可见，
界面顶部固定显示「演示数据」徽标。正式环境该模式保持关闭。

## 4. 明确不声称的内容

- 签名授权证明「部署侧有人对这批字节负责」，**不**证明上游许可方真的授过权；
  后者仍需法务/合同人工复核，本系统只保证「没有声明就不能展示」。
- 合成演示数据不含任何真实队列、文献数值或统计结论，不得用于科研、投资或临床决策。
- `score` 是加权平均的可复现计算结果，不等于生物学有效性；它只复现参考产品的排序口径。
- 结构校验通过 ≠ 数据正确。`validateAtlasContractV2` 只检查形状与引用闭合。

## 5. 接入真实受许可数据的最小步骤

1. 把许可方数据按 v2 合约转换为 `atlas-evidence.json`，`dataset.licenseRef` 填真实许可编号，
   `authorization.purpose = public_display`。
2. 用独立部署密钥执行 `issue --purpose public_display`。
3. 在部署环境写入 `*_DATA_ROOT_<APP>`、`*_DATA_SHA256_<APP>`、`*_GRANT_SHA256_<APP>`、
   `BIOMNI_ATLAS_GRANT_KEY`，保持 `BIOMNI_ATLAS_APP_MODE=licensed`。
4. `verify` 通过后重启服务；`GET /api/ops/atlas` 审计读取，`GET /api/atlas/<app>` 返回
   `status: available`，并带 `dataset` / `methodology` / `targets` / `evidence` / `provenance`。
