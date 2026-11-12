# BioAgent 生产发布记录（2026-11-12）

目标：`https://bioagent.cloud`（腾讯云 `1.117.65.211`，`/opt/biogenius/app`）。
线上从 `a8de06d6…` 升到 `c5d71c3a3f3f…`。

## 发布版本

| 项 | 值 |
|---|---|
| 上一版 | `a8de06d604237d5ce2de062f8e98cc90a0648e43`；`BUILD_ID=WJkJoRGimlKU61YDMVKM8` |
| 本次部署提交 | `c5d71c3a3f3f06cb1574c0173098aac3ba7426a2` |
| `BUILD_ID` | `-KE_s-GswnnBs_qYRGgjT` |
| 构建机 | Cursor cloud agent（Linux，Node 22，`release-provenance.mjs build`） |
| 产物 | 约 66 MB tarball（分片 scp 上传后远端拼接） |

## 本批合入

- `#622` clarify-first：分析轮次先科学对话再 A1
- `#639` A1 gate 默认 biomni；frozen 可回滚
- `#640` agent-guards 改 nightly；PR 短门禁 ci-gcp
- `#641` ui.control 已核验标签接入
- `#642` billingJobId 运行时 token 入账
- `#643` pristine unknown usage 以 0 分关闭

未合：`#634` 任务页像素门禁（截图验收另议；UI 停改）。

## 验收（发布后实测，Asia/Shanghai）

| 检查 | 结果 |
|---|---|
| `systemctl is-active biogenius` | active |
| `GET http://127.0.0.1:3000/` | 200 |
| `GET https://bioagent.cloud/` | 200 |
| `GET https://bioagent.cloud/login` | 200 |
| `GET https://bioagent.cloud/pricing` | 200 |
| `/api/about` | `version=c5d71c3a3f3f…`，`buildId=-KE_s-GswnnBs_qYRGgjT` |

远端 `git reset --hard` 未执行（app 目录无可用 origin）；以 `VERSION` + `.next` 为准。
