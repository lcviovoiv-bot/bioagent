# What's new

> See the latest BioAgent product updates, newest first.

This page lists BioAgent product updates, newest first; in the app, open **Help** → **What's New** in the sidebar to see the latest one.

**Dec 1, 2026**

HPC tool expansion, Ketcher structure previews, and Help Center rewrite

BioAgent expands its HPC compute catalog to 68 tools, adds Ketcher chemical preview formats, and launches a fully rebuilt 69-page Help Center.

* **68 HPC tools & GROMACS GA**: Added `gnina` (GPU, dev) for CNN-scored molecular docking and `opengerminal` (GPU, dev) for antibody/nanobody structure design; promoted `gromacs-cpu` and `gromacs-gpu` to general availability. See [Models and compute](/docs/features/models-and-compute).
* **Ketcher chemical previews**: Added preview and upload support for `.ket`, `.rxn`, `.cdxml`, `.cml`, and `.xyz` files alongside inline SMILES structure grids. See [Work with molecules](/docs/features/chemical-structures).
* **Rebuilt 69-page Help Center**: Updated guides, domain workflows, API recipes, and OpenAPI reference pages with full-text search (`Ctrl+K`), light/dark themes, and machine-readable `/docs/llms.txt` and `/docs/llms-full.txt` endpoints.

**Nov 23, 2026**

Chemistry and Adaptive mode

BioAgent can now help chemists decide what to make next, and a new **Adaptive** option picks a model for each task.

* Chemical structures now show inside tables and grids. Draw or edit a molecule in the structure editor and send it to BioAgent. See [Work with molecules](/docs/features/chemical-structures).
* OpenFold3, OpenFreeEnergy, REINVENT4 and Chemprop are now available on BioAgent's compute, and BioAgent runs them for you.
* New chemistry skills tell BioAgent when a method applies, how to read its outputs and how to reason about chemical data.
* Choose **Adaptive** to let BioAgent pick a model when you start a task: a faster model that uses less quota for quick questions, summaries and small edits, and the most capable model for complex analyses. Put your main question and key context in your first message so it can choose well. See [Models and compute](/docs/features/models-and-compute).

**Oct 28, 2026**

Slide and figure editor

Edit slides and figures directly in BioAgent, without downloading a file or starting a new chat.

* Slides open as an editable deck in a tab beside the chat. Click **Edit**, double-click text to rewrite it, adjust size or color in the side panel, then click **Save**.
* Click **Comment**, select an element on a slide and describe the change; your request goes to the chat with that element attached.
* Add speaker notes, click **Present** for full-screen slides, or use **Export** to download **PowerPoint (.pptx)** or **PDF (print dialog)**.
* Open an SVG from your results and click **Edit** to rewrite labels or change colors, fills and outlines, then **Download** it as SVG or PNG. See [Review and check results](/docs/tasks/review-results#edit-slides-and-figures).

**Week of Oct 19, 2026**

Pipelines

Run established Nextflow pipelines, or turn an analysis into one you can rerun.

* Open **Pipelines** in the left sidebar to choose an RNA-seq, single-cell or variant-calling workflow, or upload your own Nextflow pipeline.
* Tell BioAgent what to analyze and provide your data; it prepares the inputs, runs the workflow on cloud compute and shows each step's progress.
* To use a pipeline in an existing task, select **+** → **Resources** and choose it.
* Ask BioAgent to "turn this analysis into a Nextflow pipeline" (Beta) to get a workflow you can review, rerun and share.

See [Pipelines](/docs/features/pipelines).

**Week of Oct 5, 2026**

Search

Find past tasks, answers and files, and pick up where you left off.

* Search task titles, your requests and BioAgent's answers, preview highlighted matches, then choose **Open at message** to jump to that point.
* Search result file names, preview a file, and download it or open its original task.
* Narrow results with **Tasks**, **Files** and **Projects**, or **Only this project**.
* Open Search from the **Search** bar in the project sidebar, or press **⌘K** (Mac) or **Ctrl+K** (Windows). See [Organize your tasks](/docs/tasks/organize-tasks#find-a-past-task).

**Week of Sep 28, 2026**

Target Atlas

Target Atlas brings target evidence together in one app.

* It combines molecular, functional, clinical and literature evidence from sources including Open Targets, PubMed, GWAS Catalog, GTEx, Human Protein Atlas, CELLxGENE and ClinicalTrials.gov.
* Evidence metrics share a 0 to 1 scale, with weights you can adjust and interactive plots for comparing targets.
* Add your own data to disease dashboards and target profiles, chat with the app, and run analyses with BioAgent's tools and compute.
* To open it, expand **BioAgent Apps** on the BioAgent home screen.

**Week of Sep 7, 2026**

Models and subagents

New model choices and subagents.

* GLM 5.3 and GLM 5.3 Flash models.
* GPT 6 Astra model.
* Subagents.

See [Models and compute](/docs/features/models-and-compute).

**Week of Jul 27, 2026**

Models, Auto and email alerts

New model choices, a way to keep long tasks moving, and email alerts.

* Kimi K3 and Claude Opus 5 are available under **Custom** in the model menu in the message box.
* Turn on **Auto** to let BioAgent handle clarifying questions and plan review on its own, so longer tasks don't wait for you. You can switch it on or off when you start a task or while it runs. For complex tasks, answering and reviewing yourself still gives the best results. See [Run a task](/docs/tasks/run-a-task#let-bioagent-carry-on-with-auto-mode).
* Select **+** → **Alerts** in the message box to get an email when a task finishes, needs input or fails. Alerts stop on their own after the period you choose. See [Run a task](/docs/tasks/run-a-task).
