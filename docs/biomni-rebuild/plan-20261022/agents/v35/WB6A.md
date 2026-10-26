V3.6 主控更新（2026-10-24）：本包已独立复审并合入 main，不要重复实施。

集成代码基线 `47a3fddc0f9975cdddfd307bff68a2fdf88e17e4`，参见[本轮收口与放行](../../52_四包后继放行与收口.md)。以下 V3.5 原始范围与验收约束继续有效；其中旧基线/排队状态仅为历史。

# WB6A / WorkBuddy-6：科学输入parse与hash同快照

V3.5 / 2026-10-23。状态只在15号登记。

基线main `67553d5183a18710f713d6b20aea49c08f604c03`。可回执申领后开始。

建议分支 `workbuddy/bioagent-v35-wb6a-20261023`；目标main。

## 目标与范围

同inode写入快照一致性：审计CLI和TypeScript输入核验，承接#247后的剩余缺口。

确诊位置为审计CLI _open_raw/_inspect_counts/_inspect_metadata/_hash_fd：同一fd被先解析后重读hash，同inode原位写可改变内容。先用确定性钩子构造旧代码RED，再修为解析和raw/content hash消费同一次可信字节流/受界临时私有快照；gzip同时区分压缩raw与解压content，避免全文件无限内存。pre/post inode/size/mtime检查只能辅助，不足以证明同快照；raw_bytes必须等于实际hash字节数。拒绝截断/追加/同长度覆写、保留O_NOFOLLOW/fstat/nlink/父目录约束，不降低#247。修 Python测试_FakeStat.__getattr__中return后不可达counts.read_bytes断言，真实assert留到可执行路径。TS freezeAirwayInput当前接受字符串，保持既有字符串接口；先固定局部输入，再验证和计算hash，不为配合任务书新增文件读取或声称文件快照稳定。这里只证明审计输入的一致性，绝不能宣称已完成DEG/科学验证/批准执行；reviewed-input/adapter/store不属本包。

## 唯一允许修改的文件

- `scripts/biomni-audit/airway-input-inventory.py`
- `tests/test_airway_input_inventory.py`
- `src/lib/agent/airway-freeze.ts`
- `tests/airway-freeze.test.ts`
- `docs/biomni-rebuild/evidence/v35-20261023/WB6A/`

其他文件均只读；发现必须跨界的真实缺陷，提交最小复现给主控，不擅自扩域。

## 验收与证据

运行Python unittest该测试文件、airway-freeze TS测试及受影响类型检查；所有skip逐项解释。

## 通用执行与交付门禁

你不是独自在仓库：只改本包精确allowlist，不reset/clean或覆盖他人改动。先回执owner、task、绝对worktree路径、分支、40位base SHA及文件锁；发布任务不等于已申领。每个身份同时只写一个包，A完成且主控审查合并、释放锁并重签完整base后才启动B。跨包前置未到时可登记阻塞，不自行放开。

用户2026-10-23明确允许安装任务必要依赖。优先现有工具；记录包名/版本/用途/lock变化。除WB2B外不得改共享package/lock，可在各自外部临时目录安装测试工具，不污染他人node_modules；Prisma生成目录私有。不得更新Codex、OS、生产服务或购买付费服务。浏览器/开发测试依赖可按需安装。

临时DATABASE_URL必须在任何app/db/auth/route导入之前设置，再动态import；继承的sentinel库字节和目录不可变。禁止真实生产/HPC提交、实际资金、付费模型、外部邮件/短信发送。只读生产检查也不是本轮所需，不主动连接。不存在的真实输入/环境/能力保持unverified或blocked。

交付单包PR：完整base/head、git diff --name-status、实际命令/退出码、负例、测试数量/skip原因和未验事项；commit含[skip ci]，本地适用检查通过后自动push本人分支并开PR。由主控精确复审和组合通过后串行自动合main，不需再申请用户许可。不得自行合并，或冒称全量agent-guards/云CI/真实浏览器/真实科学运行通过。结构台账仅主控写15号。

## 最低检查命令

新增测试文件由本包实现后再执行；下列是要求，不是已通过声明。私有Prisma client与隔离DATABASE_URL须先准备好。

- `python -B -m unittest discover -s tests -p test_airway_input_inventory.py -v`
- `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/airway-freeze.test.ts`
- `node node_modules/typescript/bin/tsc --noEmit --incremental false`
