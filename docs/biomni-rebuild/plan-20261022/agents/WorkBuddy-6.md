# WorkBuddy-6 / WB-SCIENCE-06R：输入读取前软硬链接与可信路径边界

2026-10-23 / V3.0。状态 assigned_awaiting_ack，未收到本包回执不记running。

本包代码起点/patch-start：`e44ecddf25218375100786ffc84875b5d62bfacf`；分支 `workbuddy/bioagent-scientific-input-gates-20261023`；PR目标 `main`；在原 PR #226 追加修正。

## 任务与验收

1. 继续原 #226，只修 CTRL-226-loader-links 与对应读取负例；API读取路径在main基线已包含，PR可按主控裁定改base main，不能独立把旧分支无关改动带进来。
2. TS exists/stat/readFile会跟随软链接，Python策略不能保护这条读取路径。读取前校验可信输入路径/身份、symlink/hardlink边界，处理检查后替换风险；缺证明拒绝，不读取后再按结构拒绝。
3. 只使用合成敏感内容fixture，覆盖文件/父目录软链接、硬链接、受限位置、替换/大小界限；证明拒绝发生在读取前，原始输入hash不变，绝不访问真实密钥/凭据。
4. 结构合格与来源/环境真实核验分开。通用RNA问答不强制Airway；64102/8/4/~cell+dex仅冻结Airway目标；缺真实输入保持input_missing/source_unverified/environment_unverified，不输出validated:true。
5. inventory默认exit0与strict拒绝非0为现有模式约定，不单凭默认exit0报bug。核对实际门禁调用是否启用strict或明确检查status/readiness，分模式留命令/退出码；不得联网/装依赖/运行大科学实验。#234工具就绪先冻结待审，其未知CLI选项是低优先级建议，不混本包。

## 独占写入文件

- `src/lib/agent/airway-freeze.ts`
- `scripts/biomni-audit/airway-input-inventory.py`
- `tests/airway-freeze.test.ts`
- `tests/test_airway_input_inventory.py`
- `docs/biomni-rebuild/evidence/wave5-closeout-20261023/workbuddy-6/`

## 执行与回执

先读仓库AGENTS、相关已安装Next文档和42号总令。你不是独自在仓库，禁止reset/clean覆盖他人。只用已安装工具，不自动下载依赖、字体、浏览器或运行时。不得操作生产/HPC/资金/付费模型。

使用独立工作树、绝对临时DATABASE_URL；先设置环境再动态import Prisma单例；Prisma生成目录不得与其他工作树共享写入，不能隔离就回报该步骤未验。保留继承库sentinel hash前后对照。

回执 owner/task/工作树/branch/完整base SHA/文件锁确认/依赖；15号由主控唯一写入。一个身份同时只写一个任务；等待审查的旧包不得擅自新开并行修正。交完整新head、文件清单、原始命令/退出码、负例及未验项。

新测试必须提供实际执行命令；主控统一核对CI白名单是否包含，不能把CI全绿冒充新测试已跑。CI账户付款/额度导致job未启动属于外部阻塞，不改workflow掩盖，也不记为测试通过或代码失败。SSR不执行effects，未做浏览器就不能报交互通过；fixture不等于真实科学/HPC证据。

链接/替换边界证据注明OS、文件系统和打开机制；现有API不能保证的环境应拒绝并标unsupported，不能用一次静态链接负例声称消除所有竞态或代表Linux/Windows双平台通过。
