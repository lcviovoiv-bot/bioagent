# STRICT 1:1 GAP MATRIX — 2026-11-06

目标：110 页逐页 DOM/像素 1:1；唯一允许视觉差异是 BioAgent 页背景 #fff。
当前：80 parity / 13 divergent / 17 n/a / 0 unclassified。

状态说明：
- parity：内容、控件、文案、动作已对齐；尚无全量 pixel diff 证明。
- divergent：有页面但实现结构不同（多为原生 React 替代上游 blob iframe）。
- n/a：抓包为空、外部订阅面、历史别名、或用户明确排除。

## A. 13 divergent

| # | slug | 当前实现 | 严格 1:1 需要 | 证据/文件 |
|---:|---|---|---|---|
| 59 | ui__pricing | 人民币三档 + FAQ | 恢复抓包 Phylo 英文 $100/月、$83.34/月年付版式；或证明像素等价 | app/pricing/page.tsx |
| 64 | app_mjff_t2t_parkinsons__iframe | 原生 MjffSurface | 恢复 iframe 载体与父级 DOM | MjffSurface.tsx |
| 66 | ...__column_weights__iframe | 原生 Column Weights | 恢复 iframe 内的权重面板 | MjffSurface.tsx:348-400 |
| 67 | app_target_atlas__iframe | 原生 AtlasSurface | 恢复 iframe 载体 | AtlasSurface.tsx |
| 68 | ...__2x2_view__iframe | 原生 2×2 | 恢复 iframe/2×2 DOM | MjffSurface.tsx:260-340 |
| 70 | ...__target_profile__iframe | 原生全页 profile | 恢复 iframe/profile 载体 | MjffTargetDetail.tsx |
| 72 | app_target_atlas__column_weights__iframe | 原生权重面板 | 恢复 iframe 内 DOM | AtlasSurface.tsx:749-870 |
| 74 | ...__dashboard__iframe | 原生 Dashboard | 恢复 iframe 内 DOM | AtlasSurface.tsx:387-620 |
| 77 | ...__2x2_view__iframe | 原生 2×2 | 恢复 iframe/2×2 DOM | AtlasSurface.tsx:620-740 |
| 78 | ...__target_detail__iframe | 原生 summary 侧栏 | 恢复 iframe 详情载体 | AtlasTargetDetail.tsx |
| 80 | ...__genetics__iframe | 原生 Genetics | 恢复 iframe 内 Genetics DOM | AtlasTargetDetail.tsx:194-293 |
| 82 | ...__expression__iframe | 原生 Expression | 恢复 iframe 内 Expression DOM | AtlasTargetDetail.tsx:295-372 |
| 84 | ...__target_detail__iframe | 原生详情抽屉 | 恢复 iframe 抽屉载体 | MjffTargetDetail.tsx |

## B. 17 n/a

| # | slug | 为什么 n/a | 严格 1:1 需要 |
|---:|---|---|---|
| 4 | settings__connectors | 用户决定不用 Google/Dropbox/Box/GitHub/Linear OAuth；无凭据 | 外部凭据 + OAuth 流，或保留用户授权排除证据 |
| 11 | ui__transfer | 抓包按钮禁用、无内容 | 保留空态证据 |
| 32 | ui__compute_machines | 抓包只有折叠标题，内容未进 DOM | 保留折叠态证据 |
| 47 | ui__results_download | 历史索引别名，无 HTML/PNG | 索引证据 |
| 52 | settings__billing | 上游 /billing 是 Next 404；Phylo $100 订阅面 | 仅复刻 404，或保留产品分叉证据 |
| 53 | ui__billing_usage | 同上 | 同上 |
| 54 | ui__billing_coupon | 同上 | 同上 |
| 55 | ui__upgrade_external | 同上 | 同上 |
| 56 | ui__billing_details_portal | 外部 Stripe 门户，secret 已脱敏 | 保留 n/a 证据 |
| 57 | ui__upgrade_pro | 订阅面 | 同上 |
| 58 | ui__upgrade_dialog | 订阅面 | 同上 |
| 60 | ui__upgrade_pro_monthly | $100/月卡 | 同上 |
| 61 | ui__upgrade_pro_yearly | $83.34/月年付卡 | 同上 |
| 71 | mjff target_profile | 抓包未进 DOM | 保留证据 |
| 104 | start genetic constraint | 运行中瞬时态 | live A1 stream 对照 |
| 106 | start variant pipeline | 运行中瞬时态 | live A1 stream 对照 |
| 108 | start variant calling | 运行中瞬时态 | live A1 stream 对照 |

## B2. 2026-11-06 iframe 试点结果（已回退）

尝试把 Atlas/MJFF 表面放入真实 iframe（生产构建 /embed/atlas、/embed/mjff）：

- iframe 能加载，但原生 surface 缺少上游外层布局，Column Weights 与表格重叠，视觉明显劣化。
- 抓包 HTML 的 iframe JS 指向 S3 预签名 URL（X-Amz-Expires=3600），该 URL 已过期；仓库没有上游 app bundle。
- 结论：没有上游 bundle，无法恢复“功能可用且 DOM/像素一致”的 13 个 iframe 页面。
- 已将 AtlasView 回退原生实现，生产恢复到可用版本。

## B3. /settings 路由补齐（2026-11-06）

抓包真实路径是 `/settings?section=profile`，生产原先只有 `/workbench/settings/profile`，直接访问 `/settings` 返回 404。

已新增 `src/app/settings/page.tsx`，按 `section` 渲染对应面板；生产 `/settings?section=profile` 200。

像素对比：

    route 修复前: 26.8% 差异
    route 修复后: 8.21% 差异
    section 导航高亮后: 7.87% 差异
    mean: 11.55

剩余差异主要是中英文文案、资料数据、标签与布局宽度，不是路由。

## B4. 224 工具矩阵修复（2026-11-06）

矩阵生成脚本原先只读 `BIOAGENT_TOOLS`，测试读 `ALL_BIOAGENT_TOOLS()`，两边分母不同，导致 3 个断言失败。

已修：

- generator 改用 `ALL_BIOAGENT_TOOLS()`
- 测试同步同一 registry
- 重新生成 `data/biomni-tools/tool-matrix.json`

结果：

```text
inventoryTools: 224
registryTools: 229
matrixTools: 229
native: 20
routed: 209
runnable: 0
validated: 0
paramParityDiffs: 17
```

测试：

```text
biomni-tool-matrix.test.ts 9/9
a1-capabilities.test.ts 12/12
```

注意：229 是 224 上游 inventory + 5 个 registry-only 工具，不是 224 全部可执行；runnable 仍为 0，routed 209 只可起草计划。

## B5. 上游 bundle 尝试（2026-11-06）

收到用户提供的 `biomni-bundle.tar.gz`：

- `index-ClxJF_0i.js` 841 KB
- `index-C9LEtb-p.js` 566 KB
- `style-DMVSIxvf.css`
- 两份 HTML

已复制到 `public/biomni-apps/{atlas,mjff}`，重写 S3 引用为本地相对路径，生产 iframe 加载。

结果：iframe 能载入 React 外壳，但一直停在 `Loading target evidence…`。原因：

- app 通过 `window.parent.postMessage({type:"phylo-app-request", operation:"app.query"})` 请求父级 SQL 数据。
- 父级没有实现 `app.query` 数据桥，也没有抓包时的 SQL 结果。
- bundle 只含前端，不含数据。

已回退生产原生实现。若要继续 iframe 1:1，需要：

- 抓包时 `app.query` 的请求/响应 JSON，或
- 上游数据桥实现/数据库快照。

## C. 执行顺序

1. Atlas 7 页 iframe/DOM 还原（先做 dashboard + 2×2 + column weights + detail + genetics + expression）。
2. MJFF 5 页 iframe/DOM 还原。
3. pricing 与 n/a 证据/实现二选一。
4. 110 页截图 diff：1680×1050，同一 headless Chrome，cookie 注入；输出 pixel diff + bbox。
5. 224 工具逐项矩阵。
6. 生产/验收。

## D. 已测到的真实差异

pricing 生产截图 vs 抓包：

    capture 1680×1050
    prod    1680×1050
    diff pixels 51.6%
    mean diff 39.5

说明 pricing 不能算 parity。
