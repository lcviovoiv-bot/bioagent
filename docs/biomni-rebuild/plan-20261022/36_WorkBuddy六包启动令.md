> 当前执行入口：[V2.9 下一批六包](39_WorkBuddy下一批六包.md)。旧令作为历史保留。

# V2.8 WorkBuddy六包并行启动令

2026-10-23，Asia/Shanghai。用户要求审查WB1/2/3交付并再派六包，QC1/QC3最新交付同时登记。本轮现成三个原作者各接一包，新增WorkBuddy-4/5/6各接独立包；共六个WorkBuddy写入槽，与Qclaw1/2/3文件范围互斥。已有三个实例也可各分配两包，但必须分开独占工作树/会话，不能一个工作树并行两个branch。

## 可领取任务

- [WorkBuddy-1](agents/WorkBuddy-1.md)：WB-DIALOGUE-02，修真实已写入后异常/重试重复计划及processing冲突。
- [WorkBuddy-2](agents/WorkBuddy-2.md)：WB-ADMIN-03，把后台window/口径/null语义真正渲染并联调；继续#223。
- [WorkBuddy-3](agents/WorkBuddy-3.md)：WB-REF-04，修参考API测试继承数据库混用，保留投影并回归消费者。
- [WorkBuddy-4](agents/WorkBuddy-4.md)：WB-ARTIFACT-04，真实字节批量ZIP下载，逐项归属/完整性和资源界限。
- [WorkBuddy-5](agents/WorkBuddy-5.md)：WB-EVENTS-05，持久事件流cursor、分页续传、取消与归属。
- [WorkBuddy-6](agents/WorkBuddy-6.md)：WB-SCIENCE-06，科学输入冻结接真实字节/结构；缺输入和来源不伪造验证。

15是唯一状态与文件锁台账，[36配置JSON](36_执行配置.json)是启动规格。33的旧六人配置成为历史，不再作为当前owner总数的校验。原始39任务、17验收组范围不缩减。

## 配置与申领

新实例沿用客户端已有模型/工具，不需安装/下载/新插件。将下文OWNER替换为WorkBuddy-1至6；QC实例继续原包，不抢本表。

```text
你是 OWNER。仓库lcviovoiv-bot/BioGenius，先只读读取
codex/bioagent-dialogue-foundation-20261023分支的
docs/biomni-rebuild/plan-20261022/36_WorkBuddy六包启动令.md、
agents/OWNER.md、35_WB123与QC13交付复审.md及15_主控审查与派工.json本人记录。
按任务书完整base/patch_start SHA创建或继续独占工作树及branch；1/2/3继续原PR，
4/5/6从b69a4dd559109f7a1a5df003be5e6f631fbed7f1开新分支，PR base为
codex/bioagent-dialogue-foundation-20261023。不reset/clean、不覆盖他人改动。
回执：OWNER/任务ID/绝对worktree路径/branch/完整base及head/精确文件清单/git status摘要。
新实例等主控一次确认整包文件锁后写入；等待可只读核查。已授权的原1/2/3可在既有范围
继续收口，新扩展文件在主控确认时一并登记。不每一步重复求许可。
只改本人清单；发现跨锁问题交最小复现与patch建议，不回退别人修改。
不安装依赖、不收费模型调用、不写生产/真实资金/提交HPC、不自动合并。
测试先绑定绝对临时数据库再导入所有单例依赖，用合法预设哨兵证明继承数据库不变。
交付PR、完整head、命令与退出码、正负例、证据、未验证项，不把fixture/helper/SSR当端到端。
```

申领在计划PR #219评论，或回执给用户转主控；不会因评论已发布就写running。WorkBuddy-4/5/6尚未配置时仅保留任务，不能虚称已运行。原1/2/3当前收口与新增包已签发，但不能把上一包交付等价于新包ack。

## 文件与依赖边界

主控继续唯一负责共同clarification契约、CI、package/lockfile、schema/增量迁移、auth、账务/worker核心。WB2明确接管admin-console.tsx，admin-shell和management-forms仍主控；WB4只新增archive route/helper，不接管已有artifact存储/鉴权实现；WB5只接events route/helper，不接管整个agent-runs目录；WB6接原科学输入工具，不恢复Hermes。未列出的文件不因路径邻近获得所有权。

这六包可独立开发，1/2/3沿用其已推送精确起点，4/5/6不等统一全量集成。统一集成由主控在独立工作树完成，必要共享协议先以主控小提交发布。不要把多PR冲突或未审旧分支一次混入缺陷修正。

## QC1/3与HeroUI

QC1新head fc4bf79、QC3新head4065990待主控精确复审；QC2原工作台6文件仍独占。移除HeroUI全局样式单分支会让其余旧组件失去样式，这是已知组合依赖，不宣称全站完成。主控集中迁移两套旧HeroUI框架断言、清理依赖锁、生产构建及真实浏览器验收。缺jsdom不意味着浏览器一定不能验；优先用已有浏览器工具，不安装运行时。

继续保留BioAgent名称、Codex背景三色和Biomni布局/交互，不分发无许可字体。真实输入/环境缺失仍如实blocked；新增9类持久模型功能需主控另出模型/迁移设计，本批不伪造实现。
