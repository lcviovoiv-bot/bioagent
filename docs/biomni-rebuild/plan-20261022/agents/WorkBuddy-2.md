# WorkBuddy-2 / WB-ADMIN-04：参考库后台真实管理视图

签发 2026-10-23；V2.9。状态 assigned_awaiting_ack，不表示已经运行。

上包 PR #228，head `6b601c357999bd5b444d5a70811449605507eacb`，登记待审，未声明验收通过。

新分支 `workbuddy/bioagent-reference-admin-ui-20261023`；冻结代码起点 `6b601c357999bd5b444d5a70811449605507eacb`；PR 目标 `workbuddy/bioagent-admin-data-20261023`。

这是未验收父包上的堆叠 PR。父包修正应前移/同步后再继续；父包合 main 后由主控重设基线。不要把本包独立标为可合 main。

## 范围与验收

1. 另开子分支，保留 #228 的 WindowPanel、null 额度和 CSV 口径。新增 /admin/resources 附加入口；保持原 28 个目录 id 和未知路径 404。
2. 只接现有 /api/ops/references 的列表与固定版本/manifest hash 详情，先核对实际 DTO；联调依赖 #224 6ec6f01 的安全投影，不能把候选依赖当作已合 main。禁止修改 registry/API 以迁就界面。
3. 展示来源未验证、输入缺失、许可/验证状态与不可用原因；不添加虚假安装/核验成功按钮，不回传 host 路径、source.uri、ownerScope 或原始异常。
4. 平台权限撤销立即清空；切资源/筛选时隔离异步结果，错误重试不保留越权详情；未知 DTO 显示不可用。测试真实脱敏字段、长名称、空/缺失/失败、390px 和桌面。
5. 采用原生组件与既定 Codex 浅色背景；不碰 globals.css、HeroUI 包、Qclaw 工作台/登录文件。不新增静态假资源。浏览器未执行必须逐项标注。

## 独占文件

- `src/components/admin/reference-console.tsx`
- `src/components/admin/admin-console.tsx`
- `src/components/admin/admin-shell.tsx`
- `src/lib/ops/biomni/admin-navigation.ts`
- `src/app/admin/[[...section]]/page.tsx`
- `tests/reference-console.test.tsx`
- `docs/biomni-rebuild/evidence/wave4-20261023/workbuddy-2/`

## 执行与交付

先读仓库 AGENTS、相关已安装 Next 文档及最新 39 号启动令。不得自动下载依赖、字体或运行时；不得操作生产数据库、支付、HPC 或实际模型付费调用。不能覆盖其他执行者改动。15 号台账由主控唯一写入。

回执：owner / task / branch / 完整 base SHA / 独占文件确认 / 依赖；主控登记后执行。每个身份同一时间只写一个任务，上一包审查发现问题先修，不把缺陷修正混入新功能。

交付独立 draft PR、完整 head SHA、文件清单、可复跑命令、逐项结果及未验证项。测试使用已安装工具与私有临时库，数据库 URL 在 import singleton 前设置；保留原库 sentinel。没有浏览器/真实 Linux/真实科学输入就明确未验证。不得把单元测试或 CI 全绿等同科学或生产闭环。

使用独立工作树和绝对临时数据库。Prisma Client 生成目录必须独立，不得改写其他工作树共用的 node_modules 或生成客户端；不能隔离时停止该生成步骤并回报。
