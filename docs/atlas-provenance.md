# Atlas 数据来源授权、评分方法与结构化证据

面向 `Target Atlas`（靶点图谱）与 `MJFF T2T Parkinson's Atlas` 两个应用。本文件说明
三件事如何接入、如何验证，以及哪些结论**仍然不由系统给出**。

## 1. 参考实现做了什么

参考产品（biomni 的 Target Atlas / MJFF T2T）在界面上给出三层信息：

| 层 | 参考表现 | 我们的对应实现 |
| --- | --- | --- |
| 数据来源 | 页头 beta 声明「Data are sourced and reviewed using AI agents, with expert input. Errors may remain.」，靶点详情内每条结论附 Kuhn et al., 2010 一类文献条目 | `dataset.attribution` / `licenseRef` / `rightsHolder` / `distribution` + 每条证据的 `citationIds` → `citations.locator` |
| 评分方法 | `Weighted avg.` 列 + Column Weights 面板：每个列 0–2 权重（默认 1，个别 0.33），另有 Genetics / Literature / Expression / Clinical 的 pillar multiplier（0–2，步长 0.05） | `method.aggregation = weighted_mean`、`dimensions[].weight`（0–2）、`missingPolicy`、可复现的 `methodDigest`；界面权重滑块仅作 what-if，不改变已发布分数 |
| 结构化证据 | 靶点详情按 GEN / EX / RP / CX / CL / LR / SF / GO 分栏，正文 + 参考文献 + 缺口 | `evidence[]` 绑定 `targetId` + `dimensionId`，含 `assertion`、`citationIds`、`gaps`、`confidence`；接口按靶点返回，界面按维度列展开 |

参考产品把「来源」写在文案里。我们额外把授权做成**可机器校验**的对象，因为这正是此前
「尚未接入和验证」的缺口。

## 2. 三层接入点

### 2.1 证据合约 v2（`src/lib/atlas/evidence-contract.ts`）

`schemaVersion: 2` 在 v1 基础上增加：

- `dataset.attribution` / `dataset.termsRef`：展示用归属声明与许可条款定位符；
- `dataset.distribution`：**再分发声明**，`internal_only`（缺省）或 `public_display`；
- `authorization`：授权引用（编号、主体、用途、范围、起止时间），只是引用，**不是**授权本身；
- `targets[]`：每个靶点在各维度上的 0–1 取值（缺键表示未覆盖）；
- `method.aggregation` / `normalization` / `missingPolicy` / `valueSource`：显式声明聚合方式与
  值的来源；
- `method.decode`：当列值由颜色反解得到时，必填的反解元数据（见 2.4）；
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

`BIOMNI_ATLAS_APP_MODE=licensed` 额外要求 `dataset.distribution = public_display`，否则一律
返回 `not_licensed_for_display`——即使签名、用途、范围全部正确。这是「演示/复刻数据不得
冒充已授权数据」的硬闸门，而不是文案约定。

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

`method.valueSource` 三态，决定「这个分数是谁算的」：

| valueSource | 含义 | `derived` | 界面行为 |
| --- | --- | --- | --- |
| `dimension_values` | 逐列数值来自许可方导出，分数由本系统按权重重算 | true | 逐列热图 + 权重滑块可调 |
| `colormap_decoded` | 逐列数值由抓证热图色阶反解，分数按反解值重算 | true | 逐列热图 + 发布总分对照列 + 残差说明 |
| `published_only` | 源只发布了总分，本系统不重算 | false | 只显示发布值，滑块禁用 |

### 2.4 色阶反解（`scripts/atlas-decode.ts`）

抓证归档里的维表格**只有背景色、没有文字**（Target Atlas 147 行 × 31 列、MJFF 229 行 × 23 列，
逐格文本数 = 0）。因此 `published_only` 曾是唯一诚实的表达。MJFF 页面被证明可以反解：

1. 取所有非「未评估」格的填充色，按亮度排序得到统一调色板（MJFF 352 色）；
2. 每格落到调色板位置 `t ∈ [0,1]`；
3. 未知的 `t → 分值` 传递函数被拟合为**单调分段线性函数**（21 个节点），约束来自每一行
   已发布的加权总分（229 个方程），用带框约束的投影梯度求解；
4. 拟合残差写进 `method.decode.fit`，反解曲线写进 `method.decode.transfer`，界面原样显示。

实测：MJFF `pearson 0.985 / RMSE 0.030 / 最大偏差 0.093`。Target Atlas 同样处理只得到
`pearson ≈ 0.75–0.90`，因为该页是列内归一化 + 强量化（每列中位仅 12 个色阶），反解不可靠，
因此 **Target Atlas 保持 `published_only`，不生成逐列值**。这不是保守，是把可复现性写进合约：
`colormap_decoded` 缺少 `decode` 块时合约校验直接失败。

### 2.5 真实受许可数据导入（`src/lib/atlas/import.ts` + `scripts/atlas-import.ts`）

许可方给的是「清单 + 数值矩阵」两份文件：

- `manifest.json`：数据集元数据、许可编号、再分发声明、授权引用、引用条目、证据条目、
  维度定义与权重、方法描述、可选 `valuesScale`；
- `values.csv`：首行 `id,label[,proteinClass],<维度 id>...`，空格表示未覆盖。

导入器逐项拒绝：主体与 appId 不符、用途非枚举值、维度重复或缺列、表头缺 `id`/`label`、
出现清单未声明的列、靶点重复、非数字、超出 `0..valuesScale`、整行无值、`valuesScale ≤ 0`，
最后再用 `validateAtlasContractV2` 兜一遍。导入**不签发授权**，也不赋予任何权利。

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

### 3.2 导入许可数据

```bash
npx tsx scripts/atlas-import.ts --app mjff \
  --manifest licensing/mjff/manifest.json \
  --matrix licensing/mjff/values.csv \
  --out data/atlas/licensed/mjff --dry-run
```

去掉 `--dry-run` 后写入；`--force` 才允许覆盖已有数据集。成功输出里直接给出下一步的
`issue --purpose public_display` 命令与四个环境变量。

### 3.3 离线整链验证

`tests/atlas-serve.test.ts` 用真实文件走完整链路：签发 → 校验 → 评分 → 生成带来源链的
payload；并覆盖用途不符、授权缺失、撤销、换密钥伪造、数据集被改动、未配置六种失败路径。
`tests/atlas-contract-v2.test.ts` 覆盖引用悬空、重复靶点、越界取值、权重非法、维度全空。
`tests/atlas-scoring.test.ts` 覆盖分母口径、缺失处理、并列名次与权重重排。
`tests/atlas-import.test.ts` 覆盖清单/矩阵导入的 12 条拒绝路径与列值归一。
`tests/atlas-licensed.test.ts` 覆盖「许可数据 + public_display 授权可上 licensed 面」、
「同一文件仅声明 internal_only 时被拒」、以及过期授权被拒。
`tests/atlas-view.test.tsx` 覆盖渲染、逐列热图与状态码文案。

### 3.4 当前两个应用的数据状态

`data/atlas/demo/{target-atlas,mjff}/atlas-evidence.json` 的内容来自仓库内离线抓证归档
`docs/biomni-rebuild/evidence/rea-apps-20261027/dom/`（147 行 / 229 行，与参考页一致的
31 / 23 个维度与列权重）。两份数据集的 `dataset.attribution` 明确写明「取自抓证归档」，
`dataset.distribution = public_display` 与 `licenseRef = operator-declared-display-authorization`
记录的是**运营方声明已获展示授权**（2026-11-05），不是系统自行判断的结论。

- Target Atlas：`valueSource = published_only`，只展示参考页已发布总分；
- MJFF：`valueSource = colormap_decoded`，逐列值由色阶反解，界面并排给出发布总分与偏差。

## 4. 明确不声称的内容

- 签名授权证明「部署侧有人对这批字节负责」，**不**证明上游许可方真的授过权；
  后者仍需法务/合同人工复核，本系统只保证「没有声明就不能展示」。
- `colormap_decoded` 的逐列值是**推断值**，不是参考产品发布的数值；单格误差大于行级残差，
  可用于看列间强弱与排序，不宜作逐格精确比较。
- `score` 是加权平均的可复现计算结果，不等于生物学有效性；它只复现参考产品的排序口径。
- 结构校验通过 ≠ 数据正确。`validateAtlasContractV2` 只检查形状与引用闭合。
- 抓证归档不含原始数据表，本仓库不声称持有上游原始数据。

## 5. 接入真实受许可数据的最小步骤

1. 许可方数据按 3.2 的 manifest + matrix 形式落到仓库外目录（如 `licensing/<app>/`）。
2. `atlas-import.ts` 导入到 `data/atlas/licensed/<app>`；`distribution` 填 `public_display`，
   `licenseRef` 填真实许可编号，`attribution` 填许可要求的署名文案。
3. `atlas-grant.ts issue --purpose public_display` 签发，并 `verify` 复检。
4. 部署环境写入 `*_DATA_ROOT_<APP>`、`*_DATA_SHA256_<APP>`、`*_GRANT_SHA256_<APP>`、
   `BIOMNI_ATLAS_GRANT_KEY`，并按应用设置 `BIOMNI_ATLAS_APP_MODE_<APP>=licensed`
   （未设置时回落到全局 `BIOMNI_ATLAS_APP_MODE`）。
5. 重启服务；`GET /api/atlas/<app>` 返回 `status: available`、`methodology.valueSource`、
   `targets`、`evidence`、`provenance`；页面不再显示「演示数据」徽标。
