# 部署选项

> 在 BioAgent Cloud 共享云端、专属托管环境（BioAgent Hosted）或企业自有云账号（Enterprise Hosted）中运行 BioAgent

每一种 BioAgent 部署形态都包含相同的核心组件：Web 应用与智能体、用于执行代码的隔离[计算沙箱](/docs/features/models-and-compute#计算任务如何运行)、你的项目数据，以及智能体调用的基础模型。三种方案的区别在于这些组件运行在何处，以及由谁负责日常运维。

## 选择部署方案

个人研究者与小型课题组可直接使用开箱即用的 **BioAgent Cloud**；当机构需要专属隔离环境、单点登录（SSO）以及对沙箱出网白名单的细粒度控制时，建议升级至 **BioAgent Hosted**；如果合规政策要求应用与数据必须驻留在机构自有云账号与私有网络内，则应选择 **Enterprise Hosted**。

| 对比维度 | BioAgent Cloud | BioAgent Hosted | Enterprise Hosted |
| - | - | - | - |
| **适用对象** | 个人研究者与小型团队 | 需要专属隔离环境但不希望自行运维的机构 | 政策要求应用与数据必须留在自有云账号内的企业 |
| **应用与智能体** | BioAgent 统一运维的共享平台 | BioAgent 为贵机构单独开辟的专属云账号 | 贵机构自有云账号与指定 VPC |
| **沙箱与数据** | 位于共享平台，数据访问严格隔离至工作区 | 独立集群、独立数据库与独立对象存储，仅贵机构使用 | 独立集群、数据库与存储全部位于贵机构账号内 |
| **模型接入** | BioAgent 托管的模型服务 | 通过专属环境账号接入托管推理服务（如 Amazon Bedrock） | 贵机构账号内的托管模型或企业自有模型网关 |
| **登录认证** | BioAgent 账号登录 | 对接企业身份提供商（SSO） | 对接企业身份提供商（SSO） |
| **访问方式** | 公网访问 | 专属域名公网访问（前置 WAF 防护） | 仅限企业私有内网访问 |
| **运维职责** | BioAgent 全托管 | BioAgent 全托管 | 贵机构掌握云账号与网络主权；BioAgent 提供版本发布与技术支持 |

> [!NOTE]
>
> **选型前请注意**
>
> * **BioAgent Hosted** 虽为独立隔离环境，但仍通过前置 WAF 的公网域名访问；如果安全策略要求应用完全不暴露于公网，请选择 **Enterprise Hosted**。
> * **Enterprise Hosted** 并非完全断网的物理隔离（air-gapped）部署，仍需要单向出网访问 BioAgent 版本发布服务、身份登录服务与模型推理端点。
> * 不同部署方案下可用的模型、计算工具与外部连接器可能存在差异。

如需规划 BioAgent Hosted 或 Enterprise Hosted 部署，请[联系 BioAgent 企业团队](https://bioagent.cloud/enterprise)。关于安全认证与合规说明，请参阅 [BioAgent 信任中心](https://bioagent.cloud/trust)。

## BioAgent Cloud

BioAgent Cloud 是位于 [bioagent.cloud](https://bioagent.cloud) 的云端共享平台，承载全部自助订阅方案。注册登录后即可发起分析任务，应用、算力、存储与版本升级均由 BioAgent 统一运维。

> [!NOTE]
> **架构说明：** 用户通过浏览器访问 BioAgent 共享云平台，每个工作区的计算沙箱与数据彼此隔离，由平台按需调度后台模型与超算资源。

所有用户共用同一套托管服务，但沙箱执行环境与项目数据按工作区严格隔离。个人工作区默认完全私有；在团队工作区中，[项目角色权限](/docs/features/collaboration)决定哪些成员可以访问各项目的任务、文件与结果。方案与配额说明见[计费常见问题](/docs/pricing-faq)。

## BioAgent Hosted

BioAgent 为贵机构单独创建并全托管运维一套专属环境，与其他客户完全隔离。

> [!NOTE]
> **架构说明：** 组织成员通过企业 SSO 登录专属域名；应用、计算沙箱、数据库、对象存储与模型调用均运行在为贵机构单独配置的隔离云账号中。

* **专属基础设施：** 在与贵机构共同选定的云区域内独立部署云账号、网络、计算集群、数据库与文件存储。
* **受控访问：** 研究人员通过企业身份提供商单点登录，管理员可精细配置计算沙箱允许访问的外部域名白名单。
* **合规模型通道：** 模型请求通过贵机构专属环境内的受管推理服务转发，不经过公有模型 API。

## Enterprise Hosted

贵机构在自有云账号与私有子网（VPC）内部署并持有完整 BioAgent 实例，应用与数据均不流经 BioAgent 基础设施。

> [!NOTE]
> **架构说明：** 研究人员仅通过企业内网访问部署在自有 VPC 内的 BioAgent 应用、沙箱、数据与模型网关；部署集群仅通过单向出网拉取 BioAgent 发布的版本更新。

* **完全位于自有账号：** 应用、智能体与计算沙箱运行在企业自有容器集群（如 Amazon EKS），任务历史存储于托管文档数据库，数据文件存储于自有对象存储（S3）。
* **单向拉取更新：** BioAgent 提供基础设施定义与版本包，由贵机构账号内的发布流水线执行变更并单向拉取新版本，BioAgent 不会主动入站连接。
* **按需授权的支持访问：** 默认情况下 BioAgent 对贵机构云账号零访问权限。如确需排查故障，贵机构可临时开启只读支持权限，单次会话最长 1 小时且全程留痕于审计日志（如 AWS CloudTrail）。

### 企业需要准备的条件

| 准备项 | 说明 |
| - | - |
| **云账号** | 贵机构自有云账号与目标区域（当前 Enterprise Hosted 基于 AWS 架构交付）。 |
| **私有网络** | 至少跨两个可用区（AZ）的 VPC 及私有子网。 |
| **内部访问域名** | 贵机构域下的主机名及对应 TLS 证书（ACM），供内部研究人员访问。 |
| **单点登录（SSO）** | 可对接 SAML / OIDC 的企业身份提供商。 |
| **模型端点** | 账号内已开通的 Amazon Bedrock 权限，或企业自有模型网关。 |
| **出网规则** | 允许单向 HTTPS 访问 BioAgent 版本发布服务、登录认证服务与模型端点，具体白名单将与贵司网络团队共同核定。 |
| **入网规则** | 无需向 BioAgent 开放任何入站端口。 |

## 常见问题

> [accordion] 可以让 BioAgent 完全不暴露在公网上吗？
>
> 可以，但仅限 **Enterprise Hosted** 方案。BioAgent Hosted 虽为专属隔离环境，仍通过前置 WAF 的公网域名访问；Enterprise Hosted 则仅从企业私有网络内部可达。

> [accordion] Enterprise Hosted 支持完全断网（Air-gapped）运行吗？
>
> 不支持。集群仍需要单向出网 HTTPS 访问 BioAgent 版本发布服务、身份登录服务与模型推理端点。BioAgent 不会发起任何入站连接，具体出网清单会与贵司网络团队逐项确认。

> [accordion] BioAgent 工程师能访问我们的云账号吗？
>
> 默认完全不能。只有当贵机构主动开启临时支持访问时，BioAgent 工程师才能在最长 1 小时的只读会话中协助排查，且所有操作均记录在贵账号的审计日志中。

> [accordion] 三种部署方式提供的模型与工具完全一样吗？
>
> 不一定完全一致。可用模型、计算工具与连接器会因部署架构而异：BioAgent Cloud 使用平台托管的模型服务；BioAgent Hosted 与 Enterprise Hosted 通过 Amazon Bedrock 接入模型，Enterprise Hosted 还支持对接企业自有模型网关。

## 相关指南

> [card] [快速开始](/docs/quickstart)
>
> 在 BioAgent Cloud 上创建首个任务并核验分析结果。

> [card] [模型与算力](/docs/features/models-and-compute)
>
> 了解模型档位选择与后台算力调度机制。

> [card] [团队协作](/docs/features/collaboration)
>
> 共享项目并为成员分配查看、编辑或管理权限。

> [card] [计费常见问题](/docs/pricing-faq)
>
> 查看 BioAgent Cloud 的订阅方案、额度与限额说明。
