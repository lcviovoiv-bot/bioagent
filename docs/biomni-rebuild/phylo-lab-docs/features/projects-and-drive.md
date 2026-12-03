# Projects and Drive

> Organize related tasks, files, results, and project-wide instructions

A project keeps related research in one place: its tasks, its files and its
results. It can also give every new task the same context, instructions and
default skills. Use this page to set up projects and their settings.

To upload data or attach files to a task, see
[Bring in your data](/docs/data/bring-in-your-data).

## Quick Tasks and named projects

| Project | When to use it |
| - | - |
| **Quick Tasks** | The default project, for one-off work. It behaves like a normal project, including sharing files between its tasks, and you can rename it. |
| A named project | Work with a lasting research question, dataset or team. |

### Create a project

1. Open the project selector in the sidebar.
2. Select **Create a new project**.

## Tasks in a project

A task is one conversation with BioAgent. Within a project, each task has its own:

* message and execution history
* generated results
* plan, compute activity and notes
* model profile

The project sidebar shows the project's tasks and what they're doing. Use a
separate task for an analysis with a different goal or different assumptions.
Keep follow-up refinements in the same task. For how a task runs, see
[Run a task](/docs/tasks/run-a-task).

## Project files and results

Uploaded and imported files belong to a project. BioAgent can use them in any of
that project's tasks, and you can pick an existing file from **+** without
uploading it again.

Output that a task generates appears in **Results** and stays with the project.
Depending on the file type, you can preview, download, rename, move or delete
it. Internal execution files are hidden from normal file views.

> [!NOTE]
>
> Access follows the project. A file from another project must be copied,
> imported, or explicitly selected through an available product flow before the
> current task can use it.

### Suggested results

When BioAgent finishes a deliverable worth keeping, it may suggest adding it to
**Project results**. You can also ask it to suggest files. A card above the
message box lists the suggested files and what they're for.

| Button | What it does |
| - | - |
| **Review** | Opens the files so you can leave some out, change their destination folders, or edit the description before you publish them. |
| **Dismiss** | Closes the suggestion without publishing anything. |

Once added, any task in the project can use the files. In a shared project,
everyone in the project can see them. Only the person who started the task can
review or dismiss its suggestion. If a suggested file changes afterward, leave
it out of the review or ask BioAgent to suggest it again.

## Drive

**Drive** is the project's file browser. Use it to browse folders, uploads and
generated files, preview and download supported formats, rename, move or
delete content when your role allows it, and check file activity in the
project.

For uploading, organizing and previewing files in Drive, see
[Bring in your data](/docs/data/bring-in-your-data). Cloud imports copy external
files into project storage; see
[Import from cloud storage](/docs/features/cloud-storage).

## Project settings

Project settings apply to every new task in one project.

1. Open **Settings** and select **Projects**.
2. Select a project.
3. Edit the settings below. Changes save on their own.

| Setting | What to put there |
| - | - |
| **Project context** | Lasting facts BioAgent should know in every new task, such as the study, organism, assay, cohort or dataset conventions. |
| **Custom instructions** | Project-specific response or workflow requirements. Select **Add instruction** to add one. These are more specific than personal instructions but can't override safety controls. |
| **Auto attached skills** | Skills attached to the first message of every new task. Keep this list short, and limited to workflows the project really uses by default. |

> [!NOTE]
>
> Project settings are captured when a task is created. Editing them affects new
> tasks; existing tasks keep the context, instructions and skill versions they
> started with.

For instructions that apply to all your projects, see
[Personalization and memory](/docs/features/memory).

## Share a project

Team workspaces can share a project as Viewer, Editor or Admin. The project's
tasks and files follow that access. Only the person who currently has chat
access can steer a task, and only the task's creator can edit its notes. For
roles and how to share, see [Collaboration](/docs/features/collaboration).

## FAQs

> [accordion] Should I start a new task or keep going in the same one?
>
> Keep follow-up refinements in the same task. Start a separate task when the
> analysis has a different goal or different assumptions.

> [accordion] Can a task use a file from another project?
>
> Not directly. Access follows the project, so the file must be copied,
> imported, or explicitly selected through an available product flow first.

> [accordion] I changed the project context. Why doesn't my running task use it?
>
> Project settings are captured when a task is created. Existing tasks keep
> the settings they started with. Start a new task to use the new ones.

> [accordion] Who can see files added to Project results?
>
> Any task in the project can use them. In a shared project, everyone in the
> project can see them.

## Related guides

> [card] [Bring in your data](/docs/data/bring-in-your-data)
>
> Upload files and attach them to a task.

> [card] [Collaboration](/docs/features/collaboration)
>
> Share a project and choose what each person can do.

> [card] [Personalization and memory](/docs/features/memory)
>
> Set preferences BioAgent follows in every task.

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Start a task and follow it to the result.
