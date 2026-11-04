# 统一后台重建 · 界面截图（2026-11-04）

本地 dev 服务器（临时 SQLite 预览库，`admin/admin123` 超管账号）截取，用于核对：

- 只有一套外壳、一套导航、一处登录；
- 运营模块（客户、任务、会话、反馈、审批、开票、流水）已并入 `/admin`；
- 旧 `/ops/*` 308 重定向到 `/admin/*`。

| 文件 | 页面 |
| --- | --- |
| `01-login.png` | `/admin` 唯一登录屏 |
| `02-dashboard.png` | `/admin/dashboard` 平台总览（含运营待办） |
| `03-customers.png` | `/admin/customers` 客户管理 |
| `04-customer-detail.png` | `/admin/customers/user-demo` 客户详情 |
| `05-invoices.png` | `/admin/invoices` 开票申请 |
| `06-reviews.png` | `/admin/reviews` 变更审批 |
| `07-feedback.png` | `/admin/feedback` 问题反馈 |

预览库与截图脚本是临时的，已从仓库删除；截图保留为重建证据。信息架构说明见
[`docs/backend/admin-ia-20261104.md`](../backend/admin-ia-20261104.md)。
