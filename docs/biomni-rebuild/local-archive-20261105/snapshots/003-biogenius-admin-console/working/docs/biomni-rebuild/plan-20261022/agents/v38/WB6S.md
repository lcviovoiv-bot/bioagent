# WB6S — 自托管 CI 独占库与组合证据

状态 blocked；PR272 启动器子交付已合并，外部 runner 与最终组合仍待验收。owner WorkBuddy-6。

代码 base `b5118bf22402eb82382bdf1f4c67acb96df94956`；分支 `workbuddy/bioagent-v38-wb6s-20261024`；PR base main。

目标：把本轮本地可复现流程纳入 self-hosted CI，并在最终七条其他线集成 SHA 上复验。

独占文件（禁止整目录扩大）：

- `.github/workflows/agent-guards.yml`
- `.github/workflows/ci.yml`
- `.github/workflows/public-brand.yml`
- `.github/workflows/sku-matrix.yml`
- `scripts/check-reviewed-ci-coverage.mjs`
- `tests/reviewed-ci-coverage.test.ts`
- `scripts/ci-owned-postgres.py`
- `tests/test_ci_owned_postgres.py`
- `scripts/ci-browser-owned-fixture.mjs`
- `docs/biomni-rebuild/evidence/v38-20261024/WB6S/`

验收：

- Python launcher 仅创建/停止自己的临时 PostgreSQL；所有四个数据库变量在任何测试模块加载前绑定，URL/凭据不得输出；模拟启动失败也清理。
- 四 workflow 固定 self-hosted/Windows/X64；Windows 每命令失败必须使 step 失败。增加 Go compile/真实临时库回归以及浏览器证据适用步骤；禁止只 grep YAML 当 G0。
- runner 当前 offline：不创建云端 fallback、不安装服务或越权改生产配置；记录 run id/head/event/job 及排队状态。等待最终集成 SHA 后复验全部七条其他线，旧 head 绿不能代替。

最终集成门禁：WB1S, WB2S, WB3S, WB4S, WB5S, WB7S, WB8S。可以在冻结契约上并行开发；集成验收须主控发布包含前置包的新 SHA，不准自行拼装兄弟分支后宣布完成。

共同规则：申领需回执 owner/绝对 worktree/分支/完整 base SHA/独占文件；不覆盖其他 agent 改动。先读 60/62 源码优先总令及 SOURCE.lock。194 官方源文件已逐项核对，不重复搬源码。依赖可按用户授权安装，禁止隐式下载大型模型/数据。仅隔离本地测试，禁止真实 SSH/HPC、生产库、付费模型和外部通知。commit 包含 [skip ci]；允许 push/开 PR，主控精确 SHA 复审后串行合 main。不得提交账号、密码、cookie、数据库或凭据。failed/blocked/pending 必须保留；fixture 不等于真实 A1 或科学结果。

V3.9：PR272 原 head b4b5131f1fd194ab0dbea80c7c1044d1b476279d，经主控修正 head 4c2c513c36cda1d518aadd0222a49bbad7874ea0，合入 6640fbbe6aaa893ec597b377380fc56b6614745c。不要重做 launcher；先在 runner 所属机器恢复现有 listener，配置已有 PostgreSQL 安装路径 BIOGENIUS_CI_PG_BIN。当前 D 盘主控机没有 E:/WorkBuddy/actions-runner/start-with-git.cmd，不能冒充已重启。未授权安装服务或新 runner。最终门禁增加 WB7S/WB8S；现阶段可验证当前 head 的四个 workflow，不能将该绿外推为最后八包已集成。
