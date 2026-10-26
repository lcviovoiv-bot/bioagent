# 后台契约 CI 修复 / 2026-10-25

失败run40187337286，main6f73d4e1287df74a51a3f23537950b777e727a9c，agent-guards第7步。原因是测试断言落后于已交付功能：notifications为partial站内记录，导航为冻结catalog28加独立参考库入口1。原隔离检测也报告inherited_database_unchanged=true，不能归因为runner离线或数据库被修改。

只修改两份测试，不改生产实现：

- 通知从完全不支持列表移除；在独占SQLite写入真实测试行，验证partial、仅in_app/recorded、q过滤、已读/未读和不返回正文，不宣称邮件/短信已送达。
- 导航保留catalog28，单独验证参考库入口1及全部29项ID/href唯一、原目录路由与越界拒绝。

实际命令：`NODE_ENV=test BIOGENIUS_TEST_MODE=1 python -B scripts/check-admin-console-isolation.py`（PowerShell用进程环境变量设置）。结果11通过、0失败/跳过，test_exit_code0、inherited_database_unchanged=true；原始输出admin-isolation.log。使用既有已安装依赖，只运行自有测试数据库，未运行生成客户端或修改共享数据库。

独立只读代码复核通过。该修复恢复此失败步骤的测试一致性，不代表全部CI、后台28项完整产品或真实A1验收通过。合入后应在新SHA重新执行agent-guards。
