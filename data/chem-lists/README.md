# 中国官方化学品目录数据

用于按 **CAS（规范化）** 与中文名别名判定试剂危险/管制程度。匹配逻辑见 `src/lib/chem-hazard.ts`。

## 已导入目录

| listCode | 目录 | 版本/说明 | 数据文件 |
| --- | --- | --- | --- |
| WHP | 《危险化学品目录》 | 2015 版 + 2022 柴油补充 | `whp.json` |
| YZD | 《易制毒化学品管理条例》附表及增补 | 至 2025-06 | `yzd.json` |
| YZB | 《易制爆危险化学品名录》 | 2021 年版 | `yzb.json` |
| JUDU | 剧毒（危化目录备注「剧毒」） | 2015 | `judu.json` |
| TEGUAN | 《特别管控危险化学品目录》 | 2020 第一版（20 条） | `teguan.json` |
| IECSC | 《中国现有化学物质名录》 | **子集**（`coverageComplete=false`） | `iecsc-subset.json` |

权威出处与行数见 `SOURCES.json`。`raw/` 为下载缓存（已 gitignore），处理后的 JSON 入库。

## 重新导入

```bash
npm run db:push
npm run db:import-chem-lists
```

种子 `db:seed` / `db:reset` 结束时也会调用导入脚本。

## 免责声明

本数据服务运营与合规 **UX 辅助**，不构成法律意见；请以应急管理部、公安部、生态环境部等最新官方文本为准。未编造 CAS；无可靠 CAS 的条目仅保留中文名。IECSC 当前为子集，**不会**因「未命中」而武断标记「新化学物质」。
