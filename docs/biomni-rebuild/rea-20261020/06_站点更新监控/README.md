# 06_站点更新监控

逆向收官后，biomni 站点会持续迭代。本目录归档一套**增量快照 diff** 机制，用于长期跟踪「站点哪里更新了」。

## 原理

每轮抓证固化为 snapshot，新旧快照做**三维度 diff**：

1. **前端资源清单** —— JS/CSS 的 hash 变化 = 该文件被重新构建/替换（Next.js 每次构建换 chunk hash，**最灵敏的哨兵信号**）
2. **API 响应 schema** —— 哪个接口新增/删除了字段、字段类型变了
3. **目录型接口** —— capabilities / pipelines 新增/删除了哪些技能、流水线

## 文件说明

| 文件 | 作用 |
|---|---|
| `check_update.sh` | **总入口**，一条命令串起「启动 Chrome(登录态) → 抓资源 → 抓 API → 归档快照 → diff 出报告」 |
| `grab_resources.js` | 抓首页/内页 JS/CSS 资源清单（CDP 网络监听，比解析 HTML 更全） |
| `diff_update.py` | 归档 + 三维度 diff + 出报告 |
| `api_pull.js` / `api_pull.sh` | 抓一批只读 GET 端点 JSON（复用第 3 轮的抓证器） |

> 注：脚本的**可运行副本**在本机 `D:\Bioserver\_rea_web\`（含登录态 profile、snapshots 等运行时数据）。
> 本目录是证据归档副本，路径硬编码指向 `D:\Bioserver\_rea_web\`。

## 用法

```bash
cd D:/Bioserver/_rea_web
./check_update.sh                 # 重抓 + 归档当天快照 + 和 baseline diff
./check_update.sh --baseline      # 用当前结果重新初始化 baseline
```

跑完读 `diff_baseline_vs_YYYYMMDD.txt`，把发现的更新归档到 05 目录并更新 INDEX。

## 关键坑

**快照必须用同一套抓取脚本（api_pull.js）保证命名一致**，否则 diff 会因文件名不一致而失真
（实测 `bodies/` 与 `api-pull-json/` 命名规则不同，导致全部接口被误报为「新接口/消失」）。

## baseline 状态

- 位置：`D:\Bioserver\_rea_web\snapshots\baseline\`
- 内容：27 个 API JSON + 63 个前端资源 hash（2026-10-20 版站点基准）
