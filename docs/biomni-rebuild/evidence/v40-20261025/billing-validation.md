# 独占 PostgreSQL 账务验证

日期：2026-10-25。主控准备独立worktree后授权验证代理执行；没有使用开发库/生产库，没有下载或安装。

- Worktree：D:/Bioserver/biogenius-v40-billing-check-20261025
- 组合SHA：5d54b1e2a31f17881c3ed5db8d7f702732e6b7b4
- 候选：PR275 032cfa3835159429a00f706037d4f3dc0018d17a + PR278 50524cdbdceb7ee527796677e38ca9d22e5711e3
- 工具：既有 D:/Dev/Postgres/bin；缓存Go1.24.4；GOTOOLCHAIN=local、GOPROXY=off、GOSUMDB=off、GOMODCACHE=D:/Dev/gomodcache；GOCACHE为该worktree下独占_tmp/go-cache。

实际命令（从worktree执行）：

```powershell
python scripts/ci-owned-postgres.py --pg-bin D:/Dev/Postgres/bin --cwd control -- D:/Dev/gomodcache/golang.org/toolchain@v0.0.1-go1.24.4.windows-amd64/bin/go.exe test -p 1 -count=1 ./...
python scripts/ci-owned-postgres.py --pg-bin D:/Dev/Postgres/bin --cwd tests/go-ledger-contract -- D:/Dev/gomodcache/golang.org/toolchain@v0.0.1-go1.24.4.windows-amd64/bin/go.exe test -p 1 -count=1 -v ./...
```

结果：两组均退出0、无skip。auth、billing、catalog、jobs包通过，其余被列出的包无测试文件。HTTP契约TestFreezeReplayContract和TestFreezeContractUnauthenticated通过，真实启动biogeniusd。两次launcher均报告inner command exited0、cluster stopped and owned dir removed；缓存保留。

边界：这是本机Windows上的真实Go事务及HTTP服务验证，不是天河Linux结果，也未实际执行TS callControl调用链。局部组合SHA不是八包最终集成SHA，WB3S/WB4S不因此整体标completed。
