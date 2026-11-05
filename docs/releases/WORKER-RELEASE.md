# Worker / broker 发布模型（版本化发布目录）

## 为什么有这份文档

生产机 `1.117.65.211` 上，`biogenius`（Next）从 `.next` 产物跑，但另外两个 unit 曾经直接从**可变的 git 工作树**执行业务代码：

| unit | 改造前 | 问题 |
|---|---|---|
| `biogenius-agent-worker` | `tsx /opt/biogenius/app/scripts/agent-run-worker.ts` | `tsx` 现场解释 TS，`src/lib/**` 改了什么就跑什么 |
| `biogenius-broker` | `python3 /opt/biogenius/app/services/biomni-worker/ledgered_broker_http.py` | 直接读工作树里的 `.py` |

结果：发版只换 `.next`，这两个进程的版本由「昨天有人 rsync 过什么」决定。2026-11-05 实测过一次：`.next` 是 `9a17fa3c`，工作树 HEAD 却停在 `9978dfdb`，`src/lib/agent/**` 27 个文件（+1558/−49）与 `services/**` 20 个文件都在两个版本之间。

## 现在的模型

```
/opt/biogenius/
├── app/                        运行时宿主（唯一一份可变状态）
│   ├── .next/                  Next 产物（发版只换这里）
│   ├── node_modules/           依赖（worker 通过软链共用）
│   ├── data/ blobs/ .data/     运行时状态
│   ├── prisma/dev.db           线上库
│   └── vendor/biogenius/       gateway 的 Python
├── worker-releases/
│   ├── <sha-A>/               代码快照（root 所有，只读）
│   │   ├── scripts/ services/ src/ tsconfig.json package.json manifest.json
│   │   ├── node_modules -> /opt/biogenius/app/node_modules
│   │   └── data -> /opt/biogenius/app/data    （blobs/.data/prisma 同理）
│   └── <sha-B>/               上一版，保留以便回滚
└── worker -> worker-releases/<sha-A>          （unit 指向这里）
```

**代码只来自快照，状态只有一份。** unit 里出现的路径永远是 `/opt/biogenius/worker/...`，不再出现 `/opt/biogenius/app/...`（除了 `tsx` 这个解释器本身）。

unit 关键字段：

```ini
# biogenius-agent-worker.service
WorkingDirectory=/opt/biogenius/worker
ExecStart=/usr/bin/node /opt/biogenius/app/node_modules/tsx/dist/cli.mjs /opt/biogenius/worker/scripts/agent-run-worker.ts

# biogenius-broker.service
WorkingDirectory=/opt/biogenius/worker/services/biomni-worker
Environment=PYTHONPATH=/opt/biogenius/worker/services/biomni-worker
ExecStart=/usr/bin/python3 /opt/biogenius/worker/services/biomni-worker/ledgered_broker_http.py ...
```

## 为什么不是「把 TS 打包成 JS」

试过 esbuild 单文件打包，两个坑让它不划算：

1. `src/lib/plan/customer-code.ts` 用 `import.meta.url` 读同目录的 `plot_figures.py`，CJS 输出下 `import.meta` 为空；改 ESM 又要处理一批 CJS 依赖的互操作。
2. 打包会把「源码位置」压平，任何按文件相对路径找资源（`../../../../data/...`）的代码都会断。

快照目录保留了原始目录结构，`import.meta.url`、相对资源、`@/` 别名都和开发时一致，行为零变化；换来的仍然是「代码版本 = 某次发布」，这才是要解决的问题。打包可以以后做，但它解决的是启动速度，不是版本一致性。

## 发布一个新版本

构建机（干净工作树）：

```powershell
git status --porcelain=v1 --untracked-files=all     # 必须为空，脚本自己也会检查
node scripts/build-worker.mjs dist/worker           # 只拷 git 跟踪的文件，写 manifest.json
tar -czf worker-<sha>.tgz -C dist/worker .
```

目标机：

```bash
sudo bash deploy/tencent-cloud/install-worker-release.sh --tar /tmp/worker-<sha>.tgz --sha <sha>
```

脚本做的事：解包到 `worker-releases/<sha>` → 校验 `manifest.json` 的 `sourceSha` 与传入 sha 一致 → 把 `node_modules`/`data`/`blobs`/`.data`/`prisma` 软链回 `app` → **用一次性数据库冒烟**（`DATABASE_URL=file:/tmp/worker-smoke.db`，绝不打生产库）→ 切换 `/opt/biogenius/worker` → `daemon-reload` → 重启 broker 与 agent-worker → 打印新 cwd 与日志。

`--no-switch` 只装不切，用于先校验。

## 回滚

```bash
sudo ln -sfn /opt/biogenius/worker-releases/<上一个sha> /opt/biogenius/worker
sudo systemctl daemon-reload && sudo systemctl restart biogenius-broker biogenius-agent-worker
```

要退回「直接从工作树跑」的老形态（不建议）：

```bash
sudo cp -a /opt/biogenius/backups/units-<ts>/*.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl restart biogenius-broker biogenius-agent-worker
```

## 验证隔离是否真的生效

```bash
# 1. 进程 cwd 在发布目录
pid=$(systemctl show biogenius-agent-worker -p MainPID --value); readlink /proc/$pid/cwd

# 2. 决定性测试：把 app 工作树里的同名文件换成会抛错的内容，重启 worker
echo 'throw new Error("SHOULD_NOT_LOAD")' | sudo tee /opt/biogenius/app/services/biomni-worker/worker.ts
sudo systemctl restart biogenius-agent-worker
systemctl is-active biogenius-agent-worker        # 仍为 active → 说明没读工作树
sudo -u biogenius git -C /opt/biogenius/app checkout -- services/biomni-worker/worker.ts
```

2026-11-05 用这个测试实测：sabotage 之后 worker 照常 `[agent-worker] started pollMs=2000`，`cwd=/opt/biogenius/worker-releases/946c32b9…`，站点 200。

## 仍需注意

- **`node_modules` 是共享的**：worker 与 Next 用同一份依赖。`package.json`/`package-lock.json` 变化时，先 `npm ci` 再切 worker 发布，否则快照会拿到旧依赖。
- **`vendor/biogenius`（gateway）仍是「随 app 目录」的**：它 632M、改动少，暂未纳入这套快照；如果 gateway 也开始频繁迭代，应当复制同样的模式。
- **发布目录会累积**：每个版本 8 MB 左右，建议只留最近 3 个。
- **数据仍然只有一份**（软链），所以 `data/`、`blobs/`、`prisma/dev.db` 的备份策略不变。
