# FAQ

> Find a quick answer to a common question and the guide that covers it in full

Quick answers to common questions about BioAgent. Each answer links to the
guide that covers the topic in full.

## General

> [accordion] What is BioAgent?
>
> An AI research assistant for biomedical and life sciences research. It
> combines language models with bioinformatics tools, databases and compute to
> help you analyze data. To try it, follow the [Get started](/docs/quickstart).

> [accordion] Do I need bioinformatics experience to use BioAgent?
>
> No. Describe what you want in plain language and BioAgent handles the
> technical steps. Knowing your research area still helps you ask better
> questions and judge the results. See [How to prompt](/docs/how-to-prompt).

> [accordion] What types of research does BioAgent support?
>
> Biomedical and life sciences research, including genomics and
> transcriptomics, proteomics and structural biology, single-cell analysis,
> pathway and network analysis, biostatistics and machine learning, and
> literature and database searches. See [Resources](/docs/features/resources) for
> the tools and databases.

## Trust and accuracy

> [accordion] Is my data secure?
>
> Yes. We don't share your data with other users. See our privacy policy for
> details. To choose whether your tasks help train models, see
> [Manage your account and usage](/docs/account/manage-account#choose-whether-your-tasks-help-train-models).

> [accordion] Can I trust BioAgent's results? How do you prevent AI hallucinations?
>
> BioAgent links answers to their sources and shows the code it ran, and a
> scientific review checks an answer for unsupported claims. Still verify
> critical findings yourself, especially for clinical use or publication. See
> [Review and check results](/docs/tasks/review-results) and
> [Verifying AI-generated content](/docs/support/verifying-ai-generated-content).

> [accordion] How do I verify BioAgent's results?
>
> Under the latest answer, select **Review** to run a scientific review. You
> can also check the sources and code behind any answer, or ask BioAgent to
> explain its reasoning. See [Review and check results](/docs/tasks/review-results).

## Files and data

> [accordion] What file formats does BioAgent support?
>
> You can upload any type of file. BioAgent works with the common
> bioinformatics formats:
>
> | Type | Formats |
> | - | - |
> | Sequences | FASTA, FASTQ, FASTQ.GZ |
> | Alignments | SAM, BAM, CRAM |
> | Variants | VCF, BCF, GVCF |
> | Tables | CSV, TSV, XLSX, TXT |
> | Annotations | GFF, GTF, BED |
> | Images and documents | PNG, JPG, SVG, PDF |
>
> See [Bring in your data](/docs/data/bring-in-your-data).

> [accordion] What is the maximum file size I can upload?
>
> The machine details next to the message box show the limit for your workspace (for example, **25GB file limit**). Enterprise deployments may differ. For larger files, contact support.

> [accordion] How long are my files stored?
>
> For as long as you have your account. You can download or delete them at any
> time. See [Bring in your data](/docs/data/bring-in-your-data).

> [accordion] Can I upload compressed files?
>
> Yes. BioAgent supports gzip-compressed files (.gz). Compress FASTQ files to
> save upload time and storage space.

## Analysis and tools

> [accordion] What bioinformatics tools are available?
>
> Many common tools, such as Bowtie2, BWA, STAR, GATK, DESeq2, Seurat, Scanpy,
> AlphaFold and ggplot2. See [Resources](/docs/features/resources) for the full
> list.

> [accordion] How long do analyses take?
>
> It depends on your data size, the tools used and system load. Simple
> questions finish in seconds. Large genome analyses can take several hours.
> You can follow progress while a task runs. See [Run a task](/docs/tasks/run-a-task).

> [accordion] Can I run custom scripts?
>
> BioAgent writes and runs Python and R code for you, and you can ask it to
> build a custom pipeline. You can't upload and run your own executable files,
> for security reasons. See [Models and compute](/docs/features/models-and-compute).

## Compute and limits

> [accordion] What compute resources are available?
>
> Each task runs code in an isolated cloud workspace. GPUs are available for
> specific tools marked with an HPC badge, such as AlphaFold. Pro gets higher
> resource limits. See [Models and compute](/docs/features/models-and-compute) and
> the [Pricing FAQ](/docs/pricing-faq).

> [accordion] Are there limits on how many analyses I can run?
>
> Yes. Usage depends on the models and compute your tasks use, not on how many
> messages you send. Each plan has a daily allowance that resets every day,
> and Pro gets 10× the Free allowance. You can run up to 5 tasks at the same
> time on Free and up to 10 on Pro. See
> [Manage your account and usage](/docs/account/manage-account#check-your-usage).

> [accordion] What happens if I hit a limit?
>
> Once you pass your daily allowance, new messages can wait in a queue until
> your usage resets. A file over the size limit fails to upload with an error.
> See [Manage your account and usage](/docs/account/manage-account#when-you-reach-your-limit).

## Projects and organization

> [accordion] What's the difference between Quick Tasks and a project?
>
> **Quick Tasks** is the default project for one-off work. Create a named
> project for work with a lasting research question, dataset or team. See
> [Projects and Drive](/docs/features/projects-and-drive).

> [accordion] Can I give a project its own context, instructions, or skills?
>
> Yes. Open **Settings**, select **Projects** and pick a project. Set
> **Project context**, **Custom instructions** and **Auto attached skills**.
> They apply to tasks you create from then on. See
> [Projects and Drive](/docs/features/projects-and-drive#project-settings).

> [accordion] How many skills should I attach to a project?
>
> Only the ones every task needs. Each auto attached skill is read at the
> start of every task in the project, so extra skills take up context. Attach
> the rest task by task. See [Skills](/docs/features/skills-and-capabilities).

> [accordion] Can I collaborate with my team?
>
> Yes. Share a project with team members, or share one task as a replay link.
> Your personal work stays private. See [Collaboration](/docs/features/collaboration)
> and [Share results with colleagues](/docs/teams/share-results).

> [accordion] Can I export my results?
>
> Yes. Download files and figures from **Results**, and export reports to
> Word, PDF or HTML. See [Review and check results](/docs/tasks/review-results).

## Account and billing

For prices, plans, the academic discount and billing, see the
[Pricing FAQ](/docs/pricing-faq).

> [accordion] How do I delete my account?
>
> Settings doesn't have a delete option. Email [support@bioagent.cloud](mailto:support@bioagent.cloud) and we'll
> help. Your data is kept for 30 days after cancellation. See
> [Contact support](/docs/support/customer-support).

## Troubleshooting

> [accordion] My analysis is taking too long. What should I do?
>
> Check your input files are in the right format, compress large files
> (.gz), or split the work into smaller batches. If a task seems stuck,
> [contact support](/docs/support/customer-support).

> [accordion] BioAgent doesn't understand my request. How can I improve it?
>
> Say exactly what you want, mention your input files with **@**, name the
> tools or methods to use, and break big requests into steps. See
> [How to prompt](/docs/how-to-prompt).

> [accordion] I got an error. What should I do?
>
> Read the error message, then try rephrasing your request with more detail.
> If the error keeps happening, select **Help** in the sidebar, then
> **Report a bug**. See [Report a bug](/docs/support/bug-reporting).

> [accordion] My file upload failed. What went wrong?
>
> The file may be over the size limit or corrupted, or your connection may
> have dropped. Compress large files and check your connection, then try
> again. See [Bring in your data](/docs/data/bring-in-your-data).

## Still have questions?

> [card] [Contact support](/docs/support/customer-support)
>
> Get help from the support team.

> [card] [Report a bug](/docs/support/bug-reporting)
>
> Tell us when something isn't working.

> [card] [BioAgent community](/docs/support/customer-support)
>
> Chat with other researchers and the BioAgent team.
