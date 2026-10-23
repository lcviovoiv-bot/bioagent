# WorkBuddy-6 / WB-SCIENCE-09R：Python输入descriptor竞态与哈希同源

2026-10-23 / V3.3。46号独立复审退修，取代本owner此前新包；未收到申领回执不记running。

base `e242f4cca16803f221f820f6854a9ed19c4699c7`；原PR #226，分支 `workbuddy/bioagent-scientific-input-gates-20261023`。

1. 暂停V3.1 tools234包，先在226heade242f4cca16803f221f820f6854a9ed19c4699c7修Python读取竞态，不混工具目录功能。

2. 已经用合成临时counts.csv在path检查后、open前换成hardlink，成功读到替换标记。必须对实际已打开descriptor做nlink/dev/ino/type与可信路径身份校验，支持环境用O_NOFOLLOW；不支持则诚实拒绝/unsupported。

3. gzip解析、内容hash、raw hash/size必须追溯同一可信打开对象，不能_metrics按路径再打开另一文件。定义压缩原始字节与解压逻辑内容hash语义，拒绝竞态变化或保证快照。

4. 确定性hook覆盖检查后替换/父目录替换/解析后hash前替换、hardlink/symlink、gzip和受限OS；只用合成输入，绝不读真实密钥；不联网/安装/执行大科学任务。结构合格不等于来源/环境verified。

## 独占文件

- `scripts/biomni-audit/airway-input-inventory.py`
- `tests/test_airway_input_inventory.py`
- `src/lib/agent/airway-freeze.ts`
- `tests/airway-freeze.test.ts`
- `docs/biomni-rebuild/evidence/review-v30-20261023/workbuddy-6/`

先回执worktree绝对路径/完整base/文件锁。你不是独自在仓库，不覆盖他人；一身份只写一包。不自动下载依赖/运行时/浏览器，不操作生产/HPC/资金/付费模型。Prisma必须私有，临时DB保留sentinel。适用本地检查通过可自动push，所有提交加[skip ci]，回执完整SHA/命令/退出码/未验项；合main由主控串行自动处理。不得自行修改15/42台账；缺共享文件权限报告主控，不越锁。
