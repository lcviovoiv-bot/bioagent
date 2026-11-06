# billing 抓包 404 证据（2026-11-06）

## 抓包

- 文件：`_ui_capture/pages/billing.png`
- 内容：Next.js 默认 404 页
  - `404`
  - `This page could not be found.`

## 生产

| URL | HTTP |
|---|---:|
| `https://bioagent.cloud/billing` | 404 |
| `https://bioagent.cloud/account` | 200 |
| `https://bioagent.cloud/workbench/settings/billing` | 404 |

结论：上游 `/billing` 本身就是 404，不应为它实现月/年方案卡；BioAgent 的 CNY 钱包属于产品自身能力，不是漏复刻。
