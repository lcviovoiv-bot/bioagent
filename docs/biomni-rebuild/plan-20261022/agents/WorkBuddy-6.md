# WorkBuddy-6 — WB-SCIENCE-06

Airway输入来源与结构核验接线，缺输入不伪造。

先读[36总令](../36_WorkBuddy六包启动令.md)、[35复审](../35_WB123与QC13交付复审.md)。你不是独自在仓库工作，不回退别人修改。

- branch: `workbuddy/bioagent-scientific-input-gates-20261023`
- base: `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`
- PR base: `codex/bioagent-dialogue-foundation-20261023`

## 独占文件

- `scripts/biomni-audit/airway-input-inventory.py`
- `tests/test_airway_input_inventory.py`
- `src/lib/agent/airway-freeze.ts`
- `tests/airway-freeze.test.ts`
- `docs/biomni-rebuild/evidence/wb-next6-20261023/workbuddy-6/`

## 必做与验收

1. 继承Hermes已合并工具，不恢复Hermes身份，不重复创建同功能脚本。核查src/lib/agent/airway-freeze.ts对实际counts/metadata冻结是否依赖真实字节/结构，修复exists或自报来源即当verified的路径。
2. 仅对用户明确给出的本地CSV/TSV/gzip做只读hash/样本唯一性/对齐/计数合法性与配对结构校验。用户通用RNA问答不强制Airway；64102/8/4/~cell+dex只是该锁定数据集验收条件。
3. 结构合格不等于来源/科学环境verified；自填source字符串或fixture标签不作为合法原始输入证明。缺真实数据返回input_missing/source_unverified/environment_unverified，绝不validated:true、production_ready或显著性造数。
4. 拒绝pickle/二进制反序列化、联网、读取密钥、输出覆盖输入/软硬链接绕过；原始输入前后hash不变。流式处理并有上限，不自动装R/DESeq2或下载数据。
5. 提供可重跑CLI和结构负例，若有已授权真实输入才记录精确来源/字节hash/版本，不重复大规模科学实验。当前无真输入时保留阻塞，不把20测试或fixture称科学闭环完成。

## 交付

回执身份编号、实际独占工作树、完整base/head、branch、文件和git status后按36执行；4/5/6新实例主控确认后写入。提交完整SHA、真实命令/退出码、负例、证据与未验证项。1/2/3继续原PR，4/5/6各一个新PR。共享CI/依赖/schema/auth/账务/worker由主控；不得安装、收费调用、写生产、擅自合并。不把helper/fixture/SSR当真实端到端。
