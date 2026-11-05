# WB6S 主控复审修正记录

复审基于 PR #272 head `b4b5131f1fd194ab0dbea80c7c1044d1b476279d` 的缓存 diff。原回执保留为作者当时的事实记录；下列内容是后续纠正与复验，不追改原始回执的时间点结论。

## 修正

- 浏览器成功启动后，页面初始化、等待、截图和写证任一阶段异常都会进入 `finally` 并关闭浏览器。
- PostgreSQL 启动命令发出前即记录“可能已启动”；清理时校验 `pg_ctl stop` 返回码，并轮询 `pg_ctl status` 直到明确返回“未运行”。停止失败或状态不明时保留独占目录并失败退出，不删除可能仍被使用的数据文件。
- 单测改用 Python 标准库 `unittest`，移除 pytest 运行时依赖。测试覆盖停止失败、状态含糊、失败启动后的 stop 调用、确认停止后的删除、保留取证目录，以及四个 URL 环境变量和 `LISTEN_ADDR` 覆盖继承值。
- PostgreSQL 可执行文件目录通过 `BIOGENIUS_CI_PG_BIN` runner variable、兼容旧变量或 `pg_config --bindir` 发现。工作流移除作者机器专属的 `E:\postgres\pgsql\bin` 路径；runner 尚离线，故需由 runner 管理方配置 `BIOGENIUS_CI_PG_BIN` 后才能执行 CI。
- `agent-guards.yml` 保留原有 Official A1 workflow step，并在其后独立追加 owned-PG与浏览器 fixture 测试命令；官方源码复用测试在后续源码 PR 单独接入。

## 本地复验

- `python -B -m unittest discover -s tests -p test_ci_owned_postgres.py -v`：11 项通过。
- 实际 Chrome + playwright-core fixture：成功，页面标题 `ci-browser-fixture`、正文 `ok`，console/network 均 0；证据写入主控审查目录。
- 使用 `D:\Dev\Postgres\bin` 在 launcher 新建的临时集群执行 Go 1.24.4 缓存工具链，`auth`、`billing`、`catalog`、`jobs` 四包通过。`GOPROXY=off`，没有下载依赖。launcher 记录 inner exit 0，成功停止集群并删除独占目录。
- 首次误选 `D:\Dev\Go\bin\go.exe`（实际版本 1.23.6）导致 Go 版本门禁失败；launcher 仍完成了集群停止和目录删除。改用缓存中的 Go 1.24.4 后通过。日志：`D:\Bioserver\hermes207-review-20261022\review-v38\owned-postgres-correction.log`。
- Browser fixture 运行日志与截图/JSON 位于 `D:\Bioserver\hermes207-review-20261022\review-v38\browser-owned-fixture-correction`。

## 未完成的外部验证

GitHub 自托管 runner 离线；未验证远端变量 `BIOGENIUS_CI_PG_BIN` 是否已配置，也未声称 CI 通过。四项 workflow 的云端运行仍待 runner 上线。

后续补充：诊断脱敏现在移除完整 postgres/postgresql URL，覆盖大小写和带引号的 password 字段，stderr 也执行同一脱敏。新增未知凭据 URL 与 stderr 负例，最终单测 11/11。
