# BioGenius 旧版本内容清理清单（2026-12-04）

范围只限 `lcviovoiv-bot/bioagent`。不与 `lcviovoiv-bot/biomni` 对删。biomni 里没有、但属于 BioAgent 自己的产品层，全部留下。现行产品名 BioAgent / 智生云算 不动。

在刘畅确认之前，不要合并。

扫描方法：在默认分支 `main`（清理前）对已跟踪文件做不区分大小写的 `biogenius` 全文检索，并核过 `deploy/` 下的单元文件与打包脚本。命中集中在门禁、测试、以及一批日期归档文档。活代码里没有 `BIOGENIUS_*` 环境变量、没有 `biogenius-v1` SKU、没有仍在执行的 `biogenius.service` 单元文件。`vendor/biogenius` 目录此前已经不在树里。

## 删除或改写（旧版本内容）

这些不是门禁。它们把改名前的目录、账户、单元、安装根或仓库 slug 继续写在正文或配置里。

| 位置 | 处理 |
|---|---|
| `deploy/tencent-cloud/gcp-build.sh` | 删掉已经不存在的 `./vendor/biogenius/.venv` 排除项。打包逻辑其余不变。 |
| `docs/biomni-parity/RETIRE-P0-EVIDENCE-20261124.md` | 整文件删除。该文是 2026-11-24 的退役取证，主体是改名前的 systemd 单元、安装路径、环境文件和端口占用。 |
| `docs/biomni-parity/SURFACE-MODEL-20261118.md` | 定价页取证改为仓库内 `_ui_capture/pages/ui__pricing.html`。删掉本机旧检出绝对路径。结论（账本没记域）保留。 |
| `docs/biomni-parity/DEEP-DIVE-20261124-result-collab.md` | 仓库 slug 从旧名改为 `lcviovoiv-bot/bioagent`。HEAD `baab9036` 与深挖结论保留。 |
| `docs/biomni-parity/ALIGN-SWARM-20261125.md` | 删掉改名前的登录密钥文件名。留下的事实是：产机 `/opt/biomni/biomni.env` 里 `BIOMNI_SUBAGENT_RUNNER=default`。 |
| `docs/biomni-parity/GRAPH-SNAPSHOT-BACKFILL-20261124.md` | 删掉改名前的 env 备份文件名。哈希不一致、现行 `biomni.env` 与实况一致这两句保留。 |
| `docs/biomni-parity/MARKETING-4PAGES-20261118.md` | 删掉旧工作副本的 `node_modules` 与 SKU 矩阵绝对路径。SKU 核对改为仓库内 `docs/sku-capability-matrix.md`。 |
| `docs/biomni-parity/PATCH-F12-20261118.md` | 删掉三处旧检出目录（目录联接目标、`test-env.ts` 来源、`NODE_PATH`）。验证步骤保留。 |
| `docs/biomni-parity/ATLAS-BETA-MAILTO-20261118.md` | `chown` 对象改为「服务账号」，不再写改名前的账户名。`safe.directory` 与 stage 目录权限的结论保留。 |
| `docs/biomni-parity/RELEASE-F12-20261118.md` | 删掉改名前的安装根、账户名和组名。`APP_USER` 默认 `biomni` 但没有同名组、因此要传服务账号，这句保留。 |
| `docs/biomni-parity/RELEASE-20261122.md` | 冒烟假阴性改写为「改名前的网关单元 inactive」。不再写单元名。 |
| `docs/biomni-parity/RELEASE-20261123-95e7d1e0.md` | 删掉历史 Web/网关单元名、历史 env 路径、改名前的备份目录。活跃单元仍是 `biomni.service`，现行 env 仍是 `/opt/biomni/biomni.env`。 |
| `docs/biomni-parity/RELEASE-20261123-e311ace0.md` | 同上。 |
| `docs/biomni-parity/RELEASE-20261124-8430b020.md` | 删掉 `sudo -u` / `chown` 里的旧账户名，以及改名前的备份目录。`/opt/biomni/backups/dev.db.pre-skill-20261124221450` 保留。 |
| `docs/biomni-parity/RELEASE-20261124-880e3952.md` | 回滚锚点只留备份文件名，去掉改名前的目录。 |
| `docs/biomni-parity/RELEASE-20261124-f5463530.md` | 删掉退役单元的旧名字和改名前的备份目录。未停 `biomni.service`、保留 A1 与天河链路的结论还在。 |
| `docs/biomni-parity/RELEASE-20261125-8aa5cf90.md` | 删掉历史 Web 单元名和改名前的备份目录。 |
| `docs/biomni-rebuild/i18n-20261109/evidence/task13-ssr-test.log` | 三处栈帧去掉旧检出目录，只留 `tests\i18n-ssr.test.ts` 的行号。失败断言原文保留。 |
| `docs/biomni-parity/LOCAL-PATHS-20261119.md` | 删掉「GitHub 仓库目前仍叫旧名、单元文件里的旧 URL 不要改」这段。该说法已过时：仓库是 `lcviovoiv-bot/bioagent`，单元文件里没有旧 URL。2026-11-19 的扫描计数留在表里，标明那是当时的计数。 |

发版记录本身不删。删掉的是其中的旧版本路径和名字。回滚若仍要依赖改名前的磁盘路径，以产机当时的记录为准，不要从这批正文恢复旧名。

## 留下（现行门禁，不是旧版本内容）

这些文件提到退役名，是为了拦住它重新出现。正则和负例不动。

| 文件 | 为什么留 |
|---|---|
| `scripts/check-public-brand.mjs` | 仓库级公开文案门禁。`BioGenius` 在拦截正则里。CI：`.github/workflows/public-brand.yml`、`ci-linux.yml`、`ci-gcp.yml`。 |
| `scripts/check-public-brand-jsx.mjs` | 同一条规则的 JSX 扫描，注释写明它曾经漏掉这个退役名。CI：`public-brand.yml`、`agent-guards.yml`、`ci-linux.yml`、`ci-gcp.yml`。 |
| `tests/public-brand-jsx.test.mjs` | 用退役名做夹具，断言扫描器能抓住它，并且不误伤上游 Biomni 归属。 |
| `tests/billing-projects/brand.test.ts` | 断言 A12 文件不含退役名，并断言上面的门禁脚本仍然拦截它。 |
| `tests/ui-mount/wave3a-mounts.test.ts` | 断言挂载源码不含退役名。 |
| `tests/wave3e/remaining-core-routes.test.ts` | 断言核心路由源码不含退役名。 |
| `tests/wave4-patrol/daily-patrol-deltas.test.ts` | 巡检断言源码不含退役名。 |
| `tests/mcp/mcp-deploy-config.test.ts` | 断言 MCP 部署文件不含 `biogenius`。见下方「未改」。 |
| `services/biomni-worker/test_authorized_data_plane.py` | 负例：退役请求头 `X-Biogenius-Input-Metadata` 必须被拒绝。现行头是 `X-Biomni-Input-Metadata`。生产代码不再读取旧头。 |
| `docs/biomni-parity/MARKETING-4PAGES-20261118.md` 的品牌条与 grep 记录 | 写的是「页面不出现该退役名」，以及当时的检索命令。不是在用旧名自称。 |
| `docs/biomni-parity/ROUND4-20261118.md` | 「品牌门禁 grep 零命中」的验证记录。 |
| `docs/biomni-parity/LOCAL-PATHS-20261119.md` 的扫描模式与计数 | 记录 2026-11-19 搜过这个词、以及门禁必须留着。不是旧路径清单。 |

## 留下（产品层）

Next.js 应用（`src/`、`public/`）、Prisma、Go 控制面（`control/`）、worker 与 MCP（`services/`）、部署与流水线（`deploy/`、`pipelines/`）、CI（`.github/`）、测试与脚本、数据与 `_ui_capture/`、`upstream/`、环境模板、以及 BioAgent / 智生云算 品牌常量，都不因为「另一仓库没有」而删除。

`package.json` 的包名已经是 `bioagent`。`GLOSSARY.md` 仍把仓库写成 `lcviovoiv-bot/BioAgent`、把 npm 包名写成 `zhisheng-yun-suan`。这是现行品牌的过时写法，不是 BioGenius 旧版本，本次不改。

## 未改，但需要看见

`tests/mcp/mcp-deploy-config.test.ts` 把 `智生云算` 和 `zhisheng` 列进退役词。智生云算是现行产品名。这次只确认该测试仍拦截 `biogenius`，不改它对现行中文名的判断。

## 验证

- `node scripts/check-public-brand.mjs`：通过（公开文案 1456 个文件）。
- 清理后全文检索：除本清单为了记录清理而写出的退役名之外，`biogenius` 只剩「留下」一节里的门禁、负例和「不得出现」记录。
