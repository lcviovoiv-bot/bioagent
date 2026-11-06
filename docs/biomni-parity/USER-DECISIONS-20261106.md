# USER DECISIONS — 2026-11-06

用户明确选择：

## A. Atlas/MJFF 保持原生

13 个 iframe/DOM 页面不再要求恢复上游 app bundle。  
原生实现作为**用户授权 divergent**保留：

- ui__pricing
- 7 个 Atlas iframe 状态
- 5 个 MJFF iframe 状态

原因：上游 iframe JS 仅存在于过期 S3 预签名 URL，现 403；仓库与缓存均无 bundle。

## C. 17 个 n/a 按现产品保留

包括：

- Stripe/账单/订阅 9 页
- connectors OAuth
- transfer 空态
- results_download 历史别名
- compute machines 折叠态
- MJFF target profile 未进 DOM
- 104/106/108 运行中瞬时态

这些不再作为严格 parity 缺口。

## 仍待定

224 工具矩阵：

- E. 接受 fail-closed 口径
- F. 提供逐工具执行环境

页面审计在 A+C 下已全部有归属：80 parity + 13 授权 divergent + 17 授权 n/a = 110。
