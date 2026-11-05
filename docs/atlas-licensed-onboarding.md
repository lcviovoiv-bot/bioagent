# 接入受许可的 Atlas 数据

面向 `Target Atlas` 与 `MJFF T2T Parkinson's Atlas` 的导入流程。三步：**导入 → 签发 → 切换模式**。
本流程不赋予任何权利，也不判断许可是否成立；它只保证「没有声明的数据不可能出现在对外页面」。

## 0. 前置

- 许可编号、署名文案、条款链接（许可方要求原文照登的部分）
- 数据导出：每个靶点在各维度的 0–1 数值（若为 0–100 等量纲，用 `valuesScale` 归一）
- 维度定义：id、显示名、权重（0–2）

## 1. 目录与两份输入

```
licensing/mjff/
├── manifest.json
└── values.csv
```

### 1.1 `manifest.json`

```json
{
  "schemaVersion": 1,
  "appId": "mjff",
  "dataset": {
    "sourceId": "mjff-t2t-2026-11",
    "version": "2026-11",
    "rightsHolder": "<许可方名称>",
    "licenseRef": "<许可编号或合同号>",
    "attribution": "<许可要求的署名文案，原样登载>",
    "termsRef": "<条款链接>",
    "scope": "覆盖范围说明",
    "use": "对外展示",
    "distribution": "public_display"
  },
  "authorization": {
    "grantId": "grant-mjff-2026-11",
    "principal": "mjff",
    "purpose": "public_display",
    "scopes": ["display", "derive_scores", "show_evidence"],
    "issuedAt": "2026-11-05T00:00:00Z",
    "expiresAt": "2027-11-05T00:00:00Z"
  },
  "citations": [
    { "id": "cite-1", "sourceId": "<来源>", "version": "1", "locator": "<可定位串，如 DOI 或行号>" }
  ],
  "evidence": [
    { "id": "ev-1", "assertion": "<原文可核对的一句话>", "citationIds": ["cite-1"], "gaps": [] }
  ],
  "dimensions": [
    { "id": "genetics", "label": "Genetics", "weight": 1.5, "evidenceIds": ["ev-1"] },
    { "id": "expression", "label": "Expression", "weight": 1 }
  ],
  "method": {
    "kind": "externally_verified",
    "name": "<方法名>",
    "version": "1.0",
    "definitionRef": "<方法定义定位符>",
    "denominator": "分母口径说明",
    "missingPolicy": "exclude_missing"
  },
  "valuesScale": 1
}
```

- `distribution` 缺省视为 `internal_only`：只能在 demo 模式可见。
- `authorization` 必须与随后签发的 grant 一致（编号、主体、用途），否则服务端拒绝。

### 1.2 `values.csv`

```csv
id,label,proteinClass,genetics,expression
LRRK2,LRRK2,Kinase,0.90,0.40
GBA1,GBA1,Enzyme,0.80,
```

- 首行必须含 `id`、`label`；`proteinClass` 可选；其余列名必须是清单里声明过的维度 id。
- 空单元格 = 该维度未覆盖，计入 `missing`，不进加权平均分母。
- 取值必须落在 `0..valuesScale`；越界整单拒绝，不做截断。

## 2. 导入

```bash
# 先干跑，确认拒绝项与统计
npx tsx scripts/atlas-import.ts --app mjff \
  --manifest licensing/mjff/manifest.json --matrix licensing/mjff/values.csv \
  --out data/atlas/licensed/mjff --dry-run

# 确认后写入（覆盖已有文件需 --force）
npx tsx scripts/atlas-import.ts --app mjff \
  --manifest licensing/mjff/manifest.json --matrix licensing/mjff/values.csv \
  --out data/atlas/licensed/mjff
```

导入器会拒绝：主体与 appId 不符、用途非枚举、维度重复/缺列、表头缺 `id`/`label`、
出现未声明的列、靶点重复、非数字、越界、整行无值、`valuesScale ≤ 0`，并在最后再跑一遍
v2 合约校验。任何一项失败都不会写出文件。

## 3. 签发授权并钉住

```bash
export BIOMNI_ATLAS_GRANT_KEY=<64 hex，部署侧保管，不放进数据目录>

npx tsx scripts/atlas-grant.ts issue \
  --dir data/atlas/licensed/mjff --app mjff \
  --purpose public_display --days 365 --issuer legal-review

npx tsx scripts/atlas-grant.ts verify --dir data/atlas/licensed/mjff
```

`issue` 打印的 `datasetSha256` / `grantSha256` 必须由部署侧**独立**写入环境变量：

```
BIOMNI_ATLAS_DATA_ROOT_MJFF=/srv/atlas/mjff
BIOMNI_ATLAS_DATA_SHA256_MJFF=<datasetSha256>
BIOMNI_ATLAS_GRANT_SHA256_MJFF=<grantSha256>
BIOMNI_ATLAS_GRANT_KEY=<64 hex>
BIOMNI_ATLAS_APP_MODE_MJFF=licensed
```

`BIOMNI_ATLAS_APP_MODE_<APP>` 优先于全局 `BIOMNI_ATLAS_APP_MODE`，因此可以一个应用先切、
另一个继续留在 demo。

## 4. 验证清单

| 检查 | 期望 |
| --- | --- |
| `GET /api/atlas/mjff`（已登录） | `status: available`，`methodology.valueSource = dimension_values` |
| `payload.dataset.licenseRef` | 等于许可编号 |
| `payload.authorization.purpose` | `public_display` |
| `payload.provenance.datasetSha256` | 等于 `BIOMNI_ATLAS_DATA_SHA256_MJFF` |
| 页面徽标 | 显示「已授权数据」，不再出现「演示数据」 |
| 未登录 / 无权限用户 | 401 / 403，不返回任何数据 |

失败原因码（`status: unavailable`）：`unconfigured`、`invalid`、`not_contract_v2`、
`not_licensed_for_display`、`grant_missing`、`grant_signature_invalid`、`grant_expired`、
`grant_revoked`、`grant_principal_mismatch`、`grant_dataset_mismatch`、
`grant_reference_mismatch`、`grant_purpose_mismatch`、`grant_scope_missing`、`invalid_method`。

## 5. 回滚

1. 把 `BIOMNI_ATLAS_APP_MODE_<APP>` 改回 `demo`（或删掉该变量并保持全局 `demo`）→ 重启；
2. 或把 `*_DATA_ROOT_<APP>` 指回旧数据集并同步更换两个钉住值；
3. 撤销授权：在 `atlas-grant.json` 写入 `revokedAt` 后重新 `issue`，服务端立即返回
   `grant_revoked`，无需改代码。

## 6. 边界

- 导入器只做结构与取值校验，**不**校验数值是否科学正确。
- `public_display` 是运营方的声明，系统不核验合同；核验责任在法务流程。
- 抓证复刻数据（`data/atlas/demo/*`）可以在 demo 模式展示，但一旦 `distribution` 声明为
  `public_display`，它的署名与许可字段必须同步改成真实依据，不能保留「无再发布许可」字样。
