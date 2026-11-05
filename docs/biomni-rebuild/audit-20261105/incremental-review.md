# 11/2–11/5增量报告审读记录

固定SHA614f223；主控与source角色共同阅读。以下为语义判断，不把报告描述自动变为BioGenius通过。

- 审查流程：review有真实running→done/failed，报告回写用户消息；失败涉及runtime ownership。需在本仓核对review状态机、错误和重试。
- HPC运行时：limits/machines/packages为时点快照；早期仅fetchngs4任务不可代表全多步骤pipeline。11/3补rnaseq80task，process名称统计又在源码全集报告订正。
- 文件结果生命周期：result_id、签名下载和预览；一小时有效期是观察，不作为自产品固定默认。批量token仍需Cookie，单文件先鉴权再下载，Range和size/hash校验独立。
- 权限集成：Billing404、system skill只能fork、vendor未配、MCP未连、org admin无法读platform admin，只证明本账号路径结果。不能推断后端不存在/不存在越权。
- Pipeline启动：Hub跳新会话预填prompt，由agent调hpc_run_pipeline；静态按钮不能代真实作业执行。
- Skill管理：fork为user/private/editable再删除是实测；本仓skills-index静态元数据不能视为同等CRUD。
- Deck早期五篇：扩展名和marker-only HTML不足，普通上传预览失败。11/4后续真实packed下载上传预览成功，须按时点订正。
- Session系列：list/recent/search/model-profiles，title PATCH；同项目move/group null只是no-op成功。settings GET405、空/未知字段422，合法schema未确定；不得猜写参数。
- 文件夹写：create/rename/delete与清理；move-to-path dest_path是目录，不当成文件改名；SSE复制语义需本产品实现。
- 上传系列：simple POST policy闭环成功；multipart只有初始化、32MiB part和100–200MB阈值观察，未验证part PUT/complete与并发上限，不能算完整上传链。
- MCP preflight：空connectors，不代表连接后调用；OAuth未触发。分享发布flags false和读路径状态只记权限边界。
- Modules字段：初期2088 Modules+123 subworkflows；51是十条DAG模板引用的模块子集，不是全部实际使用/私有模块。字段raw→structured→cleaned过程计248inputs/385outputs/175patterns，来自上游文档HTML而非平台执行schema。
- 全量模块与容器：2085/2088字段、2084源码、2062镜像等都是当时静态爬取结果。master与实际部署pin不同；label不代表实际CPU/Mem，ECR与上游镜像不能只靠名字证明相同。
- Subworkflows：页面折叠350边与源码include514不是同一分母，均不是执行DAG。
- 官方目录核对及目录审计：2211历史集合与2204后续集合分别保留，不按旧数量派工。ea-utils/eautils重命名需要版本映射；缺失模块不能唯一推出快照日期或同步算法。
- UI捕获：102页覆盖是截图/DOM资产，不证明Atlas/T2T数据、算法、权限、编辑或运行功能已还原。
- 11/3报告链订正：7run×4端点全200；报告空体是数据而非路由缺失。runner代际只是待证原因；DAG通过dag.dot提供。
- 11/3失败与resubmit：3失败是未绑定pipeline空提交；不能外推带pipeline失败诊断。新run复用namespace但resume_count0，不等于恢复中间结果。
- 11/3源码全集：115别名80模块，观察36约45%；MAKE_TRANSCRIPTS_FASTA属于rsem alias，不能判本地缺模块。原始run JSON缺失，人工映射只支持相符名称，不能证明私有实现完全一致。
- 11/4：真实3页Deck/PPTX/packed样本，编辑截图与当前任务viewer入口不同；SSE两次完整更新；memory读写恢复；changelog10条；23条新API仅部分可实测。所有404/405/403不升级为不可实现。
- 11/5：两个literature系统skill引用规则正文更新，[@N]→自动编号Markdown→PDF；旧版本API参数被忽略，diff基于已存本地正文。需对本产品引用器独立构建并验证。

本仓交叉点：PipelinesView消费module-references.json；SkillsView/SkillDetailView消费skills-index.ts；AtlasView目前主要读状态API；PPTX parser提取文字和notes不等于Deck player。对应实施动作见EXECUTION-PLAN.md P06/P09/P10/P11/P12/P13。
