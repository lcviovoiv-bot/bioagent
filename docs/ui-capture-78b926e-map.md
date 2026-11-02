# UI capture mapping: 78b926e

Source commit: `78b926e144e0b139e135f51931b2597299c3e9f5`. Its `index.json` change and 35 new capture files cover 17 page states. The original capture PNGs remain in `_ui_capture`; their accompanying HTML contains personalized shell content, so they are not used as product assets. Pixel-level sensitive-information review could not be completed because the PNG blobs were unavailable locally.

| Capture slug (`_ui_capture/pages/`) | BioAgent route / component | 中文 / English | Status and validation |
| --- | --- | --- | --- |
| `ui__whats_new_1` | `/workbench/whats-new`, `WhatsNewView` page 1 | 从新任务开始 / Start a new task | Feature guide linking to the existing new-task route; not an upstream release claim. |
| `ui__whats_new_2` | same, page 2 | 浏览工作文件 / Browse your files | Feature guide linking to existing files. |
| `ui__whats_new_3` | same, page 3 | 探索技能目录 / Explore the skills catalog | Feature guide linking to existing skills. |
| `ui__skills_new_menu` | `/workbench/skills`, `SkillsView` | 上传技能、使用 BioAgent Lab 创建 / Upload skill, Create with BioAgent Lab | Both actions explicitly unavailable; no simulated creation. |
| `pipelines__tab_pipelines` | `/workbench/pipelines`, `PipelinesView` | 流水线 / Pipelines | Upstream references and actual BioAgent catalog status are separate. |
| `pipelines__tab_modules` | same, modules page 1 | 模块参考 / Module references | 30 upstream documentation links; module execution unavailable. |
| `pipelines__modules_page2` | same, modules page 2 | 模块参考 / Module references | 30 more upstream documentation links; module execution unavailable. |
| `pipelines__pipeline_fetchngs` | same, FetchNGS selection | 参考流程 / Reference workflow | Upstream inputs and outputs; original interactive diagram retained with an unverified-reference notice. |
| `pipelines__pipeline_rnaseq` | same, RNA-seq selection | 上游参考输入、输出 / Upstream reference inputs, outputs | Related BioAgent count-matrix and FASTQ analyses shown with their catalog states and differing scope. |
| `pipelines__pipeline_sarek` | same, Sarek selection | 上游参考输入、输出 / Upstream reference inputs, outputs | Reference only; no mapped BioAgent catalog entry. |
| `pipelines__pipeline_scrnaseq` | same, scRNA-seq selection | 上游参考输入、输出 / Upstream reference inputs, outputs | Related BioAgent count-matrix analysis; not a FASTQ workflow. |
| `pipelines__pipeline_chipseq` | same, ChIP-seq selection | 上游参考输入、输出 / Upstream reference inputs, outputs | Related BioAgent peak-summary analysis; not alignment or peak calling. |
| `pipelines__pipeline_atacseq` | same, ATAC-seq selection | 上游参考输入、输出 / Upstream reference inputs, outputs | Related BioAgent peak-count analysis; not alignment or peak calling. |
| `pipelines__pipeline_methylseq` | same, Methyl-seq selection | 上游参考输入、输出 / Upstream reference inputs, outputs | Reference only; no mapped BioAgent catalog entry. |
| `pipelines__pipeline_nanoseq` | same, Nano-seq selection | 上游参考输入、输出 / Upstream reference inputs, outputs | Reference only; no mapped BioAgent catalog entry. |
| `pipelines__pipeline_raredisease` | same, Rare disease selection | 上游参考输入、输出 / Upstream reference inputs, outputs | Reference only; BioAgent's existing human WGS/WES refusal is disclosed. |
| `pipelines__pipeline_oncoanalyser` | same, Oncoanalyser selection | 上游参考输入、输出 / Upstream reference inputs, outputs | Reference only; no mapped BioAgent catalog entry. |

Full bilingual reference input/output strings and source URLs are in `src/lib/biomni/pipeline-io.ts`; the two sets of 30 module names and source links are in `src/lib/biomni/module-references.json`. `tests/pipeline-reference-ui.test.ts` checks all ten detail selections and both module pages in both languages, the three feature-guide links and the skill-menu wording. Browser verification covers desktop/mobile and light/dark rendering in both languages, navigation, pagination, reference topology, the mobile sidebar, and locale persistence. Full screenshots and a detailed mapping are retained outside the repository as local evidence.
