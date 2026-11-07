# Biomni 应用内页对比（2026-11-07 vs 2026-11-06）

- **生成时间**: 2026-11-07 23:04:53 Asia/Shanghai (UTC+8)
- **本次抓取**: `/workspace/scrapes/biomni-full-audit-20261107/app`
- **基线**: `/workspace/scrapes/biomni-app-20261106`
- **登录**: `{"url": "https://biomni.phylo.bio/settings", "title": "Biomni Lab", "logged_in": true, "chars": 1336}`
- **计划/成功/失败**: 109 / 109 / 0

## 汇总

| 项 | 数量 |
| --- | ---: |
| 本次计划 URL | 109 |
| 成功 | 109 |
| 失败 | 0 |
| logged_in | True |
| 对比（排除 sess_*） | 109 |
| unchanged（原始 sha） | 0 |
| changed（原始 sha） | 105 |
| 　└ 仅 chrome/空白/任务列表时间 | 9 |
| 　└ 规范化后仍不同 | 96 |
| unchanged（chrome 规范化口径） | 9 |
| changed（chrome 规范化口径） | 96 |
| new（仅 20261107） | 4 |
| missing / not-revisited | 0 |
| 基线 unique-urls | 127 |
| 基线已排除 sess_* | 22 |
| 基线非 ephemeral unique | 104 |

**说明**: 本次 revisit 约 109 条（canonical + skills）；基线 unique 127（含 22 条 `/tasks/sess_*`）。基线有而本次未再访记入 **missing_not_revisited**，不是抓取失败。

原始 sha 几乎总会变（抽取空白 + 侧栏相对时间）。**解读请优先看 chrome 规范化计数。** 部分 skill 页本次正文更短（未完整展开 overview/files），会记为 content_diff。

## new（仅本次）

| URL | 状态 | sha旧 | sha新 | 备注 |
| --- | --- | --- | --- | --- |
| `https://biomni.phylo.bio/settings` | new | `` | `82a0d3fd1b20` |
| `https://biomni.phylo.bio/workspaces/new` | new | `` | `74d87f04ecd8` |
| `https://biomni.phylo.bio/` | new | `` | `738e49b4d7bf` |
| `https://biomni.phylo.bio/projects/proj_8c9b116ac5` | new | `` | `7daabee2ed3d` |

## changed — chrome 规范化后仍不同（前 40）

| URL | 状态 | chrome旧 | chrome新 | 备注 |
| --- | --- | --- | --- | --- |
| `https://biomni.phylo.bio/new` | changed | `238d9b2a8d8e` | `71c2d8b16ffa` | base=`01-new-dashboard.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills` | changed | `6535db033c0b` | `9b12330b6d08` | base=`02-skills.json` content_diff_after_norm
| `https://biomni.phylo.bio/pipelines` | changed | `6bae96283eef` | `02e8d69a68d2` | base=`03-pipelines.json` content_diff_after_norm
| `https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks` | changed | `bd25b50bb633` | `8bbf8250ed1a` | base=`05-tasks-list.json` content_diff_after_norm
| `https://biomni.phylo.bio/files?drive=project-drive&projectId=proj_8c9b116ac5` | changed | `221f4005d23e` | `46e95f1ca359` | base=`07-drive-user-uploads.json` content_diff_after_norm
| `https://biomni.phylo.bio/files?drive=project-drive&projectId=proj_8c9b116ac5&view=published` | changed | `6bf3cab42b9d` | `d68523bad4f9` | base=`10-published-timeline.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills` | changed | `6535db033c0b` | `50789bdfbd68` | base=`02-skills.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_0008d582238d9a1f65a2322b3bf71728?section=marketplace` | changed | `809b9b86f9ab` | `790833745b38` | base=`skills/035-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_019caa158c8a4011b19285967639a364?section=marketplace` | changed | `809b9b86f9ab` | `e91f8bd75f29` | base=`skills/007-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_024b2165ef874c1aa509a07168b27d98?section=marketplace` | changed | `85f14258b294` | `be07f7805d84` | base=`skills/028-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_026594560e74406e95ae04d293b2c798?section=marketplace` | changed | `85f14258b294` | `6db05d36d291` | base=`skills/091-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_027f1b2b3b7545b0a8612b42568ae761?section=marketplace` | changed | `85f14258b294` | `55893592c552` | base=`skills/072-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_07ba09ea0abd44ffb709ee4b6af33668?section=marketplace` | changed | `3d5c8cb6e4db` | `3cae48aab887` | base=`skills/058-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_08c0e01956d643148a85f5334cfd7abd?section=marketplace` | changed | `62b210cb74dc` | `790833745b38` | base=`skills/074-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_1428c3775e3d807bc46446cc90c2a6a0?section=marketplace` | changed | `85f14258b294` | `e40b64874221` | base=`skills/002-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_1770b7f9d13954ae16b07b3ec91515bf?section=marketplace` | changed | `85f14258b294` | `52b9243e753c` | base=`skills/097-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_1a2d4c938cf0cd29657bf065517bca3a?section=marketplace` | changed | `809b9b86f9ab` | `f36fb3635d08` | base=`skills/011-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_1a8778953dd0983960538d806c807ee9?section=marketplace` | changed | `85f14258b294` | `d731ef555b19` | base=`skills/033-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_1de0c57c38270f6702c80157011ab521?section=marketplace` | changed | `85f14258b294` | `f1b9c2190d3d` | base=`skills/096-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_206b4bf7080d00a289bb97143936de68?section=marketplace` | changed | `85f14258b294` | `3d747315d8fb` | base=`skills/081-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_21c4aae0e24ee315b4095239a58ceb6c?section=marketplace` | changed | `62b210cb74dc` | `7c96b23e5832` | base=`skills/101-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_22386fd18cc3c926fa4840dbd38742ad?section=marketplace` | changed | `85f14258b294` | `842af40deaea` | base=`skills/075-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_26fd7b7e1ad64ad89d97bb183182d4f0?section=marketplace` | changed | `85f14258b294` | `0f84141b33d1` | base=`skills/024-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_30aae8fada7b78e30f7275374cebbe68?section=marketplace` | changed | `809b9b86f9ab` | `20c6c01ba5c8` | base=`skills/012-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_30b65ae0dee54a929017fbc760aefe01?section=marketplace` | changed | `85f14258b294` | `e6c16d708bb8` | base=`skills/092-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_3433ea4640ad46929510cc17c8e4d606?section=marketplace` | changed | `85f14258b294` | `b5784441db76` | base=`skills/099-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_35e45ff33cb141a981a3fc5711c4760f?section=marketplace` | changed | `85f14258b294` | `cd61330537de` | base=`skills/038-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_37c83b1a2ba2ef32921254e95c376919?section=marketplace` | changed | `85f14258b294` | `a44106a44d0e` | base=`skills/010-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_3a9f742f9ccb071b1720a6c41dfdbb38?section=marketplace` | changed | `85f14258b294` | `abd302a30ec7` | base=`skills/088-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_3b0f28f5e91e373bd891d0fcc1078bde?section=marketplace` | changed | `85f14258b294` | `fc4ddd9f5a8a` | base=`skills/066-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_3c74126c13f23c21c90c86e80818ba16?section=marketplace` | changed | `85f14258b294` | `e537fe4696d9` | base=`skills/049-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_40063c54fad9439a9acd36c76a25983f?section=marketplace` | changed | `85f14258b294` | `ea4772b32227` | base=`skills/030-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_4824c98eebb04d268bd7434b34682102?section=marketplace` | changed | `85f14258b294` | `a4fe2fcdcd71` | base=`skills/098-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_4aec92a664ad4b63baaf2b4981daa277?section=marketplace` | changed | `809b9b86f9ab` | `486938430060` | base=`skills/020-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_4bc5d18f9f1e5aa889f0edec9df4346c?section=marketplace` | changed | `809b9b86f9ab` | `ac07a5d04f8f` | base=`skills/013-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_4fd6fa5f7294443f987c36586080b69f?section=marketplace` | changed | `85f14258b294` | `ed8eee4d9328` | base=`skills/009-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_51a601b71a454a00aa0d378fe8e3205c?section=marketplace` | changed | `85f14258b294` | `656bf6329f48` | base=`skills/006-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_546a8868863342c093eb2570dcd538f4?section=marketplace` | changed | `809b9b86f9ab` | `11f1be42c79f` | base=`skills/019-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_56f6a5b3514ba76baf5bca5c0c83d704?section=marketplace` | changed | `85f14258b294` | `1ab681abff90` | base=`skills/045-overview.json` content_diff_after_norm
| `https://biomni.phylo.bio/skills/skill_57ac6963ab7d26bdd50823638a00473e?section=marketplace` | changed | `85f14258b294` | `24af8c2e9f71` | base=`skills/086-overview.json` content_diff_after_norm
| ... | +56 more in APP_DIFF.json | | | |

## changed — 仅 chrome/空白/任务列表（前 20）

| URL | 状态 | sha旧 | sha新 | 备注 |
| --- | --- | --- | --- | --- |
| `https://biomni.phylo.bio/skills/skill_032628bba2f145cfba0f7c5acb46ee45?section=marketplace` | changed | `9729d2ba3271` | `703fecd18764` | base=`skills/062-overview.json` chrome_or_whitespace_only
| `https://biomni.phylo.bio/skills/skill_1c6f8253c75e4fca5754cfe885207a35?section=marketplace` | changed | `d36c9e20f3ae` | `37a2322462fe` | base=`skills/069-overview.json` chrome_or_whitespace_only
| `https://biomni.phylo.bio/skills/skill_62f7fe9a2d3e475983cadecafd0547e3?section=marketplace` | changed | `9729d2ba3271` | `37a2322462fe` | base=`skills/063-overview.json` chrome_or_whitespace_only
| `https://biomni.phylo.bio/skills/skill_766a6b49ed5b3c59f192151a23a46400?section=marketplace` | changed | `bdca45d53257` | `37a2322462fe` | base=`skills/048-overview.json` chrome_or_whitespace_only
| `https://biomni.phylo.bio/skills/skill_907fb984a34e5e38b4497a8966da9ff6?section=marketplace` | changed | `9729d2ba3271` | `37a2322462fe` | base=`skills/051-overview.json` chrome_or_whitespace_only
| `https://biomni.phylo.bio/skills/skill_ba99051fddd1d71feb9c6b74443592be?section=marketplace` | changed | `9729d2ba3271` | `37a2322462fe` | base=`skills/021-overview.json` chrome_or_whitespace_only
| `https://biomni.phylo.bio/skills/skill_bed70a7f98864bd48324eb9295c4fdd0?section=marketplace` | changed | `9729d2ba3271` | `37a2322462fe` | base=`skills/046-overview.json` chrome_or_whitespace_only
| `https://biomni.phylo.bio/skills/skill_dd3e525ed3e84cb9a73aa45781117110?section=marketplace` | changed | `9729d2ba3271` | `37a2322462fe` | base=`skills/015-overview.json` chrome_or_whitespace_only
| `https://biomni.phylo.bio/skills/skill_f55142b5be96e79ec64484a53f8087a4?section=marketplace` | changed | `9729d2ba3271` | `37a2322462fe` | base=`skills/031-overview.json` chrome_or_whitespace_only

## missing / not-revisited

| URL | 状态 | sha旧 | sha新 | 备注 |
| --- | --- | --- | --- | --- |
| (none) | | | | |

## 落盘

- 正文: `app/pages/*.txt`
- 截图: `app/shots/*.png`
- 进度/摘要: `app/progress.json`, `app/summary.json`, `app/login.json`
- 本对比: `app/APP_DIFF.json`, `app/APP_DIFF.md`
