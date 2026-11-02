# 智生云算 / BioAgent 新增研究映射（待裁决）

固定源码提交 `8a8912324af10a80267b856128454628f9e82eb1`；PR362计划快照 `51de535786505b630db0cea3595cbdb7bf1bf2ba`。

33份全文、2066条非空来源行已逐条留存并关联到19项既有任务验收增补。所有条目 `not_adjudicated`；不代表实现完成或生产接受。

新增增补使用 REA-DELTA-20261102 命名空间；沿用 T00–T38 父任务，不重建既有 REA-20261102-001..122。索引中第1–3轮不属于本次33文件范围。

## 修正与冲突

- 只读权限报告未fork；后续fork/read/delete补充，不覆盖编辑/分享未测。
- 未调用preflight后来补成4请求空结果，OAuth/tool仍未测。
- 后续仅同项目/null no-op，不能关闭非空分组与跨项目任务。
- 后续只增加422负例，合法schema与写入未完成。
- 初始化未上传由后续小文件真实POST/complete补充；multipart不受此证明。
- 60MB未触发，5GB触发；仅初始化与abort。
- 60MB<阈值<=5GB缩为100–200MB观测区间，精确边界未知。
- 2088目录项中51精确slug匹配，2037保持索引；另51DAG节点未匹配。
- HTTP200/title不是schema；后续取得Input/Output原始段落。
- HTML段落字段化产生248input/741output，含占位。
- 741降379不是能力下降；规则和成功模块数50/51变化。
- 清洗失败ataqv_mkarv但补齐声称bcftools_stats；不能无证据认定同一修复。
- 质量报告称模块内完全重复已消除，跨模块meta正常；需原始各轮数据复算。
- 5历史run仅fetchngs有3process容器，不覆盖51module。
- 无deck文件后来补上传/tree/API200，仍未渲染。
- 早期点击行未找到入口；后来hover Preview明确，不能继续称UI未接入。
- meta+marker不足，真实player bundle及成功渲染仍缺。
- 汇总完成标签不覆盖正文未做，不替代研发/部署验收。

## 可整合的验收增补

### REA-DELTA-20261102-GOV — 研究声明与完成状态裁决

既有任务：T01, T28。状态：`not_adjudicated`。

1. 逐条对照归档全文、原始采集产物和账号/时间范围；研究中的“完成”不转换为实现完成。
2. 目录/可达/字段化/已调用/真实运行/科学验收分别登记；索引引用但不属于本33文件的第1–3轮保持外部依赖。
3. 所有修正链和冲突保留前后来源；批准前不更新生产GO或关闭既有任务。
4. BioAgent 中文品牌保留智生云算；第三方 Phylo/nf-core 名称与历史证据原文保留。

待核对：总覆盖矩阵“可访问面已完成、剩余均需权限额度”的概括未逐项证明；settings schema、精确阈值等还存在待研究内容。

### REA-DELTA-20261102-BILLING — Billing 路径和真实支付证据

既有任务：T26, T32, T38。状态：`not_adjudicated`。

1. 逐一核实报告6个billing GET路径的当前合同、登录主体与错误分类，不由404推定必须付费或端点不存在。
2. 测试支付或真实商户授权另行安排；支付、余额、账单、失败、退款与幂等账本对账留证。

待核对：本报告没有支付/订阅/充值成功证据；不触发新付费。

### REA-DELTA-20261102-RBAC — 组织与平台管理员及集成密钥边界

既有任务：T27, T30, T31, T35。状态：`not_adjudicated`。

1. member/org-admin/platform-admin 对已列admin路径的允许/拒绝、撤权和审计逐项验证，不把组织admin升级为superadmin。
2. 7个vendor配置状态按主体读取；masked_key/null与can_auto_create不产生实际调用能力；密钥只经受控配置并验证隔离和脱敏。
3. 405仅登记当前GET不允许，不推导全部允许方法；以正式schema或实际受控调用补证。

待核对：未配置vendor无法证明集成可用；平台admin正向能力未测试。

### REA-DELTA-20261102-SKILL — Skill 所有权和 fork 生命周期

既有任务：T12, T27, T35。状态：`not_adjudicated`。

1. 系统skill只读/fork与用户副本编辑分开，验证owner、forked_from_skill_id、private默认和跨用户拒绝。
2. fork→read→edit→组织分享/撤回→delete逐项记录真实状态；不可把can_edit=true当编辑已验证。
3. 删除204后复读不存在，验证保留系统原件；entrypoint及脚本资源另与既有REA技能任务逐项关联，不重新创建104项。
4. 发布/公开审查需要独立权限与内容审核验收；can_make_private=false的上下文需解释而非强制全局规则。

待核对：仅一系统skill及一fork样例；编辑、共享、公开审查未执行。

### REA-DELTA-20261102-MCP — MCP preflight、连接与调用

既有任务：T13, T27。状态：`not_adjudicated`。

1. 复核4种preflight请求与空connectors结果，区分未启用/未连接/无可用工具；空结果不等于协议全部支持。
2. GitHub platform_oauth和Linear dcr在明确授权后验证连接/撤销/工具白名单/调用审计及跨租户隔离。
3. 连接秘密不进入报告或payload；失败和过期传播到真实UI，不伪装工具成功。

待核对：未OAuth、未连接、未调用工具；“preflight只读”仅本组观测，需服务合同证明。

### REA-DELTA-20261102-LAUNCH — Pipeline Hub 到受批执行入口

既有任务：T15, T19, T21, T23。状态：`not_adjudicated`。

1. 10条pipeline入口保留prompt/pipelineUrl/pipelineName/pipelineRevision，导航只创建/预填任务意图，不直接提交HPC。
2. 输入确认→冻结明确版本及预算→批准→真实hpc_run_pipeline链路留证；无批准不得执行。
3. 在已授权测试预算内验证成功、输入缺失、429限额和失败UI；不以链接跳转证明执行。

待核对：只观察fetchngs 1.13.0入口；未创建session、发送消息或提交run。

### REA-DELTA-20261102-SESSION — Session 列表搜索与模型档案

既有任务：T07, T23, T27, T35。状态：`not_adjudicated`。

1. project/recent/search返回的身份、project、时间、匹配片段与incomplete/capped字段按完整分页结果测试并做跨项目权限验证。
2. 文件名、结果路径、消息搜索分别验证；报告只保留前10KB的列表不能作为完整性证据。
3. standard/fast/premium及locked自定义模型仅呈现真实配置；实际模型选择、provider/usage和fallback另验，不照搬历史模型名。
4. 普通session app_state 422与app session正向路径分开，不把settings GET405当设置读取成功。

待核对：未切换模型、未创建session；历史profile不等于本产品已支持或可购买。

### REA-DELTA-20261102-TITLE — Session 标题写入与恢复

既有任务：T23, T27。状态：`not_adjudicated`。

1. PATCH session_name合法非空更新、空值422、授权拒绝和重复请求验证，保留原标题并复读确认恢复。
2. 验证标题改变对列表、最近记录、搜索和并发编辑的影响；不把一次PATCH200等同全部同步。

待核对：仅最小长度1被观测，最大长度/空白/Unicode及并发规则未知。

### REA-DELTA-20261102-GROUP — 项目组与跨项目 Session 迁移

既有任务：T23, T27, T31。状态：`not_adjudicated`。

1. 项目身份、默认/共享/角色等字段与真实权限一致；空groups列表正确呈现。
2. 受控双项目和非空分组中验证create/delete/order、session move/group、children迁移计数和文件权限变化；测试后恢复。
3. 同项目move200/child0和group null只是no-op验收，不替代跨项目迁移；越权目标与撤权必须拒绝。

待核对：没有非空分组或真实跨项目迁移，不能标生命周期完成。

### REA-DELTA-20261102-SETTINGS — 取得合法 Session settings 合同

既有任务：T23, T35。状态：`not_adjudicated`。

1. 从合法UI操作或正式schema定位支持字段、默认值、类型及版本，不能凭未知字段猜写。
2. 保留GET405、空PATCH422、auto_review_enabled:false422负例；合法最小PATCH要复读/实际行为及恢复证明。
3. 未知字段处理、越权、并发与审计按服务合同验收，不因同一错误文本认定所有字段行为。

待核对：未完成任何有效设置写入；“只支持PATCH”尚未穷尽允许方法。

### REA-DELTA-20261102-FOLDER — 文件夹创建重命名删除

既有任务：T16, T23, T27。状态：`not_adjudicated`。

1. create→rename→delete→tree复读完整链，空目录filesRenamed/filesDeleted=0与成功目录状态同时成立。
2. 非空目录、同名冲突、路径规范化、跨项目拒绝和中断恢复另测；原有文件hash/数量不变。
3. bulk-delete与folder move stream只是已知schema，必须有独立授权/幂等/恢复验证后才标支持。

待核对：本轮只空测试目录，无真实文件或跨项目操作。

### REA-DELTA-20261102-MOVE — 复制 SSE 与目录语义

既有任务：T04, T16, T23, T27。状态：`not_adjudicated`。

1. copy-to-uploads SSE start/progress/complete顺序和重连去重、实际副本hash及归属验证；原始结果保持不变。
2. dest_path按目录处理；renamed.csv作为目录不能显示为成功改文件名，UI明确目的目录。
3. 独立文件rename合同待发现；禁止把move-to-path当rename。删除副本/目录后复读并保留原件。

待核对：未找到rename不证明不存在；仅单文件11B副本、无跨项目或批量删除证据。

### REA-DELTA-20261102-SIMPLE — Simple 上传真正闭环

既有任务：T16, T23, T27。状态：`not_adjudicated`。

1. batch files/project_id/base_path/idempotency_key服务端验证；simple的upload_fields与file以S3 POST form发送，不误用PUT。
2. 初始化pending→S3成功→complete→tree可见→delete复读绑定同file_id与内容hash；失败、重复complete和孤儿pending清理可恢复。
3. 临时AWS字段和预签URL不入持久日志/仓库；类型/大小/配额/扫描及跨项目访问分别验收。

待核对：首次初始化未上传的结论后由简单上传闭环补充；病毒扫描、限额、失败恢复仍未测。

### REA-DELTA-20261102-MULTIPART — 分片阈值与实际完成验收

既有任务：T16, T23, T27, T32。状态：`not_adjudicated`。

1. 保留60/100MB simple、200MB–5GB multipart观测；精确阈值与MB/MiB单位由正式配置/字节测试确定，不硬编码为200MB。
2. multipart初始化无upload_url/fields；part_size观测32MiB，part-urls对象和expires_at按schema处理，不输出凭据。
3. 实际分片PUT→ETag顺序→complete→内容hash/tree复读，覆盖缺片、乱序、重复、过期、断连/续传、配额失败。
4. abort与delete是不同操作，验证未完成对象/账务清理；初始化/abort200不等于大文件上传完成。

待核对：未上传任何multipart内容或complete；不以初始化声明大文件可用，不启动未授权大流量任务。

### REA-DELTA-20261102-SHARE — 分享发布与回放灰度

既有任务：T16, T25, T27, T35。状态：`not_adjudicated`。

1. effective flags按global/org/user来源呈现，关闭态禁止创建动作；GET405/404保留原错误，不猜测成功或权限原因。
2. 获授权灰度环境中验证share创建/邀请/撤销及publication request/cancel/republication审核流。
3. 公开replay/artifact分享最小权限、撤销即时生效、匿名/跨组织拒绝及审计；发布需独立明确授权。

待核对：所有写路径未执行，flags=false不证明全部账号或部署都不可用。

### REA-DELTA-20261102-CATALOG — 模块目录覆盖与 DAG 对应

既有任务：T01, T20, T28。状态：`not_adjudicated`。

1. 固定目录快照、slug、去重规则与分页：UI74页、有效1–70/末页18、71–74空页及2088唯一链接分别重算。
2. 10 pipeline/102唯一DAG节点逐一标注51精确slug匹配与其余51待解释；精确同名不等于版本、运行路径或平台封装已验证。
3. 先平台引用/skill引用/自定义模块/验证模块，2037其余保持索引级；不能从旧1211索引或本51个样本宣称全量深挖。

待核对：需原始modules_inventory和pipelines_dag_full；报告未归档其全文。

### REA-DELTA-20261102-SCHEMA — 51 模块 schema 清洗与补证

既有任务：T10, T20, T28。状态：`not_adjudicated`。

1. 逐模块固定文档版本/内容hash，保留title/description/Input/Output/Topics/Tools与每个字段的原始定位。
2. 清洗器移除HTML残片、空占位和分组标题，同时保留真实结构化meta与通道分组语义；字段唯一规则可复算。
3. 分阶段复算248/741→247/379(50模块)→248/385(51模块)/175pattern/49meta输出；不能将不同样本/清洗规则计数相加。
4. 核对清洗失败ataqv_mkarv与补齐称bcftools_stats的矛盾，取得每模块成功/错误记录和重试hash后才裁定补齐。
5. 175 pattern与其余210无pattern区分未知/不适用；验证fastqc示例pattern含义，不擅自修原文。
6. Tools许可文本作为来源而非自动许可批准；平台定制、容器和资源另取得可信实现/运行证据。

待核对：D:\Bioserver\_rea_web\platform_module_fields_v2.json被多轮复用，无各轮hash；源码或报告不能证明生产schema。

### REA-DELTA-20261102-PROVENANCE — HPC process 容器与资源追溯

既有任务：T19, T20, T21, T22。状态：`not_adjudicated`。

1. 历史5run逐条区分2completed/3failed、pipeline null、containers缺失；只有fetchngs的3process镜像可作为该历史run证据。
2. 建立process→DAG→module+version显式映射并保存完整镜像digest；截断digest不能进执行白名单。
3. CPU/内存/时间及平台镜像限制从合法清单或获授权新run获取；未覆盖模块保持unknown，不照抄第三方ECR为配置。

待核对：4run无containers，不能映射51模块；本次不付费、不提交HPC任务。

### REA-DELTA-20261102-DECK — Deck 入口、格式及渲染边界

既有任务：T16, T23, T25, T27。状态：`not_adjudicated`。

1. .deck.html作为文件预览类型，分别验证上传/tree/签名URL与真正renderer挂载，不将preview200当渲染成功。
2. 正确入口hover→Preview file及/files previewFile参数；早期点击文件行未挂载与后续发现入口保留为修正链。
3. 普通HTML和仅marker/meta样例须显式fallback下载/不可预览；需要合法兼容packed样例及依赖/许可后才实现renderer。
4. 验证多页/翻页/全屏/关闭/导出/分享权限，以及不可信HTML脚本沙箱与资源加载边界。
5. 保留第三方Phylo player原名作为格式证据，不伪称自研或把marker当官方bundle。

待核对：仍未成功渲染任何packed deck；“需要官方bundle”是报告推断，具体完整结构、许可与可替代实现未证实。；DOM没有iframe/canvas不充分证明renderer不存在；未验证权限/额度不能据此排除它们。

## 交接文件

- source-manifest.json：全文路径、源提交、Git blob及SHA256。
- research-task-mapping.json：任务引用、验收标准、修正关系、计划编号去重结果。
- source-line-ledger.jsonl：逐非空行原文、行号、段落与任务关联。

没有访问真实支付、外部MCP账号或HPC执行，没有修改应用源码，也没有推送计划。第三方品牌与历史证据保留原文。
