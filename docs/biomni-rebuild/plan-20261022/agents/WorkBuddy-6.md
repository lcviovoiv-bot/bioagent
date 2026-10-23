# WorkBuddy-6 / WB-SCIENCE-10R：完成Python descriptor与hash同源退修

2026-10-23 / V3.4。assigned_awaiting_ack，不因任务发布记为running。

第一阶段base `e242f4cca16803f221f820f6854a9ed19c4699c7`；分支 `workbuddy/bioagent-scientific-input-gates-20261023`；原/关联PR #226。本轮交付 #234 head `8397c6a0a5a1d9fd3d43311cd4fd77eaf8bd20b6` 已登记待复审，不能替代本包前置。WB3代码修正目标main，证据243保持纯文档；WB1/2子PR保留现有堆叠base直到主控放行。

## 任务与验收

1. 226仍为e242f4cc，原P1未修；234 CLI新head8397c6a0已接收并冻结待审，不重做参数门禁。先修226的检查后路径替换和_metrics重开hash竞态。

2. 主控已用临时counts.csv检查后、open前换成hardlink，确定读到合成替换标记。应对实际打开fd做type/dev/ino/nlink与可信身份检查，支持平台用O_NOFOLLOW，父目录替换也需可验证保证；不支持则诚实拒绝unsupported。

3. gzip原始hash/size、解压content hash和解析字节追溯同一可信对象，禁止按路径再次打开另一文件。补检查后替换、解析后hash前替换、gzip、多链接与OS差异；禁止unpickle/真实凭据/联网或安装。

4. 冻结input_missing/source_unverified/environment_unverified语义，通用RNA不强迫Airway目标；修复不能把结构检查升级为科学验证成功。回执OS/实际打开机制及未验Linux范围。

## 独占文件

- `scripts/biomni-audit/airway-input-inventory.py`
- `tests/test_airway_input_inventory.py`
- `src/lib/agent/airway-freeze.ts`
- `tests/airway-freeze.test.ts`
- `docs/biomni-rebuild/evidence/v31-repair-20261023/workbuddy-6/`

## 执行规则

先回执owner/task/绝对worktree路径/完整base SHA/分支/文件锁。你不是独自在仓库，不reset/clean覆盖他人，不强推他人提交。一个身份同时只写一阶段；跨PR按任务书检查点串行，不能把互不相关修正混一个PR。已交付head冻结，开始修正时明确patch-start；不得追逐远端latest。

只用已安装工具，不自动下载依赖、字体、浏览器、运行时。遵守仓库AGENTS及相关Next文档；不改生产数据库/HPC/真实资金/付费模型。Prisma生成目录私有，临时DATABASE_URL先于动态import绑定，保留sentinel哈希与目录对照。

本地实际运行适用检查后可自动push本人任务分支，提交信息含[skip ci]；合main由主控精确复审/组合通过后串行自动处理，不需再次申请用户确认。不冒充云端CI通过，不把SSR/mock/合成数据视为真实浏览器/科学/生产验收。交付完整head、文件清单、命令/退出码、原始证据及未验项。15号与42配置由主控唯一写入。
