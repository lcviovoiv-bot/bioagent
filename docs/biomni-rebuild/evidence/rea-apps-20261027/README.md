# Biomni 两个 App 的离线抓证补充

归档日期：2026-10-28（Asia/Shanghai）。这是已有记录的归档日期，**不是已核实的原始捕获时间**。

范围为 MJFF Targets to Therapies Parkinson's Atlas、Target Atlas，以及相关 iframe、2×2、Column Weights、Dashboard、TMEM175 与 APP 详情。材料来自本机 `D:/Bioserver/_ui_capture/pages/`。原件保留原位；本次没有登录、重新抓取、下载外部资源、运行捕获脚本或调用科研服务。

## 交付与来源

- [manifest.json](manifest.json) 登记全部 55 个选定原件：24 个 HTML、24 个 PNG、7 份捕获脚本报告。逐项包含原件大小和 SHA256、归档路径、处理方式及排除原因。
- 归档数据产物为 30 个唯一文件、3,819,825 字节：11 份脱敏静态 DOM、12 份外层结构摘要、7 份报告元数据投影。正文、清单和归档程序不计入这个数据产物统计。
- `dom/` 保存 iframe 的静态 HTML 副本。保留可核对的页面文字、表格和部分样式，并去掉行尾空白；删除脚本、SVG/canvas、活动 iframe、外部资源加载、外部链接导航及事件处理。首部明确标记静态证据，并设置限制网络和执行的 CSP。不能作为交互回放或视觉一致性证明。
- `shell-structure/` 只保留外层页面的固定结构摘要，例如所属 App、文件标签及 iframe 数量。它不是完整外层 DOM。任务、聊天、上传文件名、账号和水合状态没有归档。
- `reports/` 只保留原报告的成功 slug 与计数。`bodySample`、自由文本 notes、探测详情和其他可能携带用户状态的字段均未发布。原脚本的 success 是历史采集声明，不能替代主控交互验收。
- 同一脱敏内容以 SHA256 去重，多份源记录可以指向同一归档文件。APP Genetics/Expression 原件可能拥有相同 DOM；不同截图滚动位置或标签文件名不能证明两次 DOM 状态不同。

原始捕获时间与当时页面 URL 缺少可独立校验的记录，统一登记为 `unknown`。不拿文件修改时间冒充捕获时间，也不把带签名资源地址当成页面导航来源。外部依赖以去敏后的地址或明确占位符列在对应 manifest 记录中，并标明 `not_bundled_not_fetched`。

## 可观察事实及限制

- 两个 App 的 iframe DOM 中均有表格/筛选与权重、Dashboard 等界面文字。MJFF 中可见 Expert Rank、TMEM175 等展示；Target Atlas 中可见 APP、Genetic evidence summary 和 Expression 等展示。
- MJFF 的 `target_profile` 文件名不能证明 profile 已打开：对应 PNG 仍展示 2×2 分布图。`target_detail` 另有记录，必须按其实际页面内容区分，不能把这两个文件合称已验证详情闭环。
- Target Atlas 某些 `target_detail` 记录仍是主页面标题；APP 的 Genetics/Expression 记录标题才显示 `APP | Target Atlas`。文件名和脚本 success 不能替代这一状态区分。
- 卡片打开新任务、权重修改后的实际重排、导航返回与状态保持，属于待补的真实交互验证。本包没有执行这些动作；静态 DOM 不能证明服务端调用或状态持久化成功。
- 表内分数、Expert Rank、表达数据及遗传证据是页面展示事实，未独立重算或核验科学有效性。没有恢复、验证其权重算法或后台计算实现。
- iframe 引用了外部 App JavaScript/CSS；这些 bundle 未随本批材料落地，本次也未下载。不能将渲染后的 DOM 声称为 App 的完整可执行源码，更不是商业 Biomni 的完整后台源代码。

## 隐私与截图

24 个原始 PNG 均未进入 Git。实际查看发现，名称含 `__iframe` 的 PNG 也可能是完整工作台截图，包含私有任务列表和上传文件名；文件名不能作为安全发布依据。其源 hash、大小和排除原因保留在清单中。未对原始 PNG 做生成式修改，也未用生成图片替代抓证。

HTML 副本去除了带用户/组织/会话路径的资源 URL、签名查询参数、UUID 标识、邮箱、活动脚本和外层用户状态。所有非页内链接均中和为不可外跳占位；依赖清单中的部分公开 URL 查询参数也一并丢弃，可能降低来源精度；这是有记录的脱敏损失。原始文件没有更改。归档旨在支持产品结构对比，不能替代后续经批准的纯 App 截图或真实运行验收。

## 本地复核

使用 Python 标准库，无依赖安装和网络请求：

```powershell
python -B docs/biomni-rebuild/evidence/rea-apps-20261027/archive_capture.py verify
python -B docs/biomni-rebuild/evidence/rea-apps-20261027/archive_capture.py verify --source-root D:/Bioserver/_ui_capture/pages
```

第一条核对所有数据产物的大小/hash、清单引用、无额外数据文件、敏感模式及活动元素/CSP；第二条额外读取原件核对全部 55 份来源 hash 与选定范围。成功只代表这些离线归档检查通过，不代表真实浏览器渲染、交互、CI、科研或生产验收通过。

本目录的 `.gitattributes` 对三个数据子目录关闭文本换行转换，避免 Windows checkout 的 CRLF 转换使清单中的原始字节 hash 失效。程序与说明文件仍遵循仓库正常文本规则。

重建命令为 `archive_capture.py build --source-root <本机原件目录>`。重建不会清理未知文件；发现陈旧或额外文件时 verify 会失败，需人工检查，不应盲目删除。
