# Qclaw：分支与所有权正式裁定

主控批准：**新建 `qclaw/biomni-execution-fixes-20261022`，不得在其他agent原PR分支小修或强推。** 本文件解除“原作者不是我”的所有权阻塞，不需要再次申请同一事项。

基线采用20记录的主控已审实现SHA；它保留#187真实执行链且新增WB-01合同。创建自己的工作树，回执路径、branch/base/current HEAD与独占文件后直接执行QC-01a/c。原19的文件边界和实际执行验收要求继续有效。

按精确远端HEAD读取#192/#198/#199/#181/#190/#196/#197的源码和对应测试，先刷新并记录SHA；只选本包所需文件，不能整树合并旧rebuild分支或导入各PR的workflow。Git fetch失败可以使用GitHub API按固定commit读取，并核对blob SHA/文件hash。选取副本到新分支允许修改，但不宣称原PR已被你更新。

先修跨session/owner/project检查点恢复、不可变快照和shell独立argv，然后组合实际reference manifest字节/hash与submit gate。不要只继续新增合同。完成每个小PR后交回精确SHA、来源blob、反例、调用点和测试日志。原runtime store/billing、worker adapter、运行审批API及共享CI仍归主控；接口修改交主控集成。

**#201另行处理：** 主控刷新发现原作者已将HEAD更新到 `b87d607a4d41d4d6f33ec7a316b6433ea344e93c`。这说明原HPC smoke任务仍在推进。你先不重复修改 `scripts/hpc-smoke/`，只读查新diff并提交剩余问题；主控复审新HEAD后再决定是否转交，不能用13:15旧反例指挥重复修复。QC-01b暂标“原作者处理中、等待最新HEAD复审”，不阻塞独立的QC-01a/c。

QC-02/03 OS隔离/真实HPC仍须满足19的环境/资源/终止/权限证据；新分支授权不构成生产HPC提交或权重下载授权。产品界面名为BioAgent；上游Biomni名称、源码许可和provenance锁保留，不能批量替换内部协议名称。
