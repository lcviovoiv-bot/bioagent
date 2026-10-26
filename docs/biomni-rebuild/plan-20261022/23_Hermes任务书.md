# Hermes Agent：HE-01 科学输入与验收准备

主控新增第三条实施线。状态：`assigned_awaiting_ack`；本任务书供转交，不代表已通过外部程序自动发送。任务映射原T11/T14/T17/T18、W08/W09的**独立准备子集**，不代表完整科研闭环已验收。

## 基线、分支与独占范围

从20记录的主控实现base SHA新建 `hermes/biomni-science-input-audit-20261022` 及自己的工作树；回执owner、路径、base/head、文件和是否已有其他任务。不要改已有实施者分支，不reset/clean他人WIP。

仅拥有新增文件：

- `scripts/biomni-audit/airway-input-inventory.py`（Python stdlib，只读输入）。
- `tests/test_airway_input_inventory.py`（合成小数据测试，不能作为真实科研证据）。
- `docs/biomni-rebuild/evidence/hermes/he01-input-inventory.json`。
- `docs/biomni-rebuild/evidence/hermes/HE01_INPUT_AND_ENVIRONMENT.md`。
- `docs/biomni-rebuild/evidence/hermes/HE02_SCIENCE_PROTOCOL_DRAFT.md`（方案草稿，非科学结论）。

不得修改WorkBuddy组织/账务/后台/DAG文件、Qclaw执行器/dispatch/HPC/mount文件、主控schema/workflow/运行核心和计划登记表。需要接口或资源改动给主控提准确建议，不擅自扩大目录权限。

## 第一阶段：真实输入来源盘点

先读原01/02/07计划、09中T11/T14/T17/T18、10中A03/A04、既有Airway结构代码和当前项目research ledger（若存在）。本包不开展多阶段调参实验，不能自行修改主控科研账本。

只读定位工作区已有合法counts/metadata及来源说明：优先已有显式manifest和归档目录索引，再按候选文件名做有界检索。不要递归hash整块RAID或生产/data/projects、/scratch；需要服务器信息时只使用已配置`ssh bioserver`进行有界只读查询，并记录范围。不得读取/输出密钥、token、session或受保护身份文件。

候选记录来源/发布版本、许可与获取条件、准确路径（公开交付脱敏）、bytes、SHA256、counts维度、gene/sample ID唯一性、缺失/负数/非整数/非有限值、metadata列和顺序映射、配对重复单位。64,102基因×8样本×4配对是待核验结构，不是把任意结果表或两基因fixture补成该大小的目标。找不到合法原始counts就明确`input_missing`；来源/许可无法证明则`source_unverified`，不要自动下载或借用泄露目录推定许可。

工具只处理明确给出的文本CSV/TSV/gzip输入；可流式hash/统计。禁止pickle/不可信反序列化、自动解包执行脚本、写回原输入、自动联网或安装依赖。缺输入时非零退出并输出结构化原因，不输出“validated:true”。测试覆盖样本错位/重复ID、缺metadata、负数/小数/NaN、fixture过小、合法小合成输入的结构检查；合成输入的source类型必须清楚标fixture，不能通过生产Airway验收。

## 第二阶段：环境与独立科学验收方案

只读检查已安装R/Rscript、airway/DESeq2/apeglm/annotation版本；使用`Rscript --vanilla`做版本查询，禁止install/update。记录可用解释器、库版本、缺失项及现有container digest/锁文件的可核查程度。候选环境未固定则标environment_unverified。

形成方案草稿：分析单位、配对变量、`~ cell + dex`可识别性、过滤/normalization/contrast、多重比较、独立重算策略及数值容差冻结依据；列出对照/缺失/列错位/伪重复/错误assembly负例。**不强制823 DEG、不以PCA分离为目标、不根据heldout调阈值。** 不能在本包启动实际DESeq2/HPC/GPU或调用付费模型。真正实验由主控先冻结验收、写ledger、落实数据/环境/预算后另行授权HE-02。

## 交付和退出

提交一个小PR，包含base/head/tree、逐文件独占清单、盘点命令/exit code、输入hash/来源证据、环境版本、unknown/blocked清单和下一步最小依赖。测试命令用已安装Python：

```powershell
python -B -m unittest discover -s tests -p test_airway_input_inventory.py -v
python -B scripts/biomni-audit/airway-input-inventory.py --help
```

主控审查工具确实只读、输出不含敏感值后再接CI。来源未齐时，**盘点任务可以交付，真实Airway验收继续开放**；不能将输入缺失包装成科研完成。产品对外名称BioAgent，上游Biomni的源码署名/许可/hash保持完整。
