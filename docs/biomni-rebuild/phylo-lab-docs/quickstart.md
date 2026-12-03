# Get started

> Go from your first sign-in to a result you have checked

This guide takes you from your first sign-in to a result you can check and
refine, in one pass through the basics. Each step links to the page with the
details.

## 1. Set up your account

The first time you sign in, BioAgent asks a few short questions and then
starts your first tasks for you.

1. On **Tell us about yourself**, enter your **First Name** and **Last
   Name** and fill in the other required fields. Select **Continue**.
2. Answer the questions about your research or work, so BioAgent can suggest
   tasks that fit it. Select **Continue** after each step. You may also be
   asked which coding language and image format you prefer.
3. On **Let's get started**, check the suggested tasks. **Your first
   conversation** is the task you land in. Tasks under **Running in the
   background** are all selected; select one to clear it.
4. Select **Enter BioAgent**. Your tasks start in the **Quick Tasks**
   project.

> [!NOTE]
>
> The questions depend on how your organization runs BioAgent. Some
> workspaces skip them, and not every workspace gets background tasks.

## 2. Find your way around

A task page has the project sidebar on the left, the chat beside it, and
panels for the plan and files on the right. Files you open appear as tabs
in the middle.

| Where | What it's for |
| - | - |
| **Projects** (left rail) | Shows or hides the project sidebar with your tasks. Tasks waiting for you are pinned under **Awaiting input**. |
| **Search** (**⌘K** / **Ctrl+K**) | Finds past tasks, messages and files. Also at the top of the project sidebar. See [Organize your tasks](/docs/tasks/organize-tasks#find-a-past-task). |
| **Skills** (left rail) | Opens the Skill Hub. See [Skills](/docs/features/skills-and-capabilities). |
| **Help** (left rail) | **Documentation**, **Watch Tutorial**, **What's New** and ways to [contact support](/docs/support/customer-support). |
| Profile picture (left rail) | **Settings** and **Log out**. |
| **To-dos** | The steps BioAgent plans for the task, ticked off as it works. |
| **Results** | The files the task produced. Select one to open it as a tab. |
| **Compute** | The machines, background processes and jobs the task runs on. |
| **Notes** | Your notes for the task, plus BioAgent's own notes when it writes some. |

To hide panels you don't need, select **Layout** at the top of the task
and turn off their switches under **Layout Configuration**. Drag the
border between areas to change their width. Your layout applies to every
task.

## 3. See what BioAgent can do

* **Explore BioAgent Capabilities**, under the message box on a new task,
  shows featured analyses. Search it, or select **Browse all
  capabilities →** to see every one. Select a card marked **Start** to put
  its starter prompt in the message box. Nothing runs until you send it.
  Cards marked **Soon** can't be started yet.
* The **Resources** page lists the databases, tools and packages BioAgent
  can use. Add `/resources` to the end of your BioAgent web address to
  open it. See [Resources](/docs/features/resources).

## 4. Choose where the work belongs

Use **Quick Tasks** for a one-off question. For an ongoing experiment or
dataset, create a project so its tasks can share files and project context.

1. Open the project selector in the sidebar.
2. Select **Create a new project**.
3. Give it a clear name.

You can add context, instructions and auto-attached skills later under
**Settings → Projects**. See [Projects and Drive](/docs/features/projects-and-drive).

## 5. Start a task and add your data

In the project sidebar, select **+ Task**. A task is one conversation with
BioAgent. Keep each task to one line of analysis, so its files, decisions and
follow-ups stay easy to follow.

Select **+** beside the message box to attach what the task needs:

| Option | What it does |
| - | - |
| **Upload files** or **Upload folder** | Adds data from your computer. |
| **My files in BioAgent** | Attaches a file already in the project, or a file another of your tasks produced. |
| **Import from cloud storage** | Imports files from Google Drive, Dropbox, Box or a link, when that feature is turned on. |
| **Draw molecule** | Attaches a structure you draw as a SMILES file. See [Work with molecules](/docs/features/chemical-structures). |
| **Resources** | Adds databases, scientific tools and software. You can also type `@`. |
| **Skills** | Adds reusable workflows. You can also type `+`. |
| **Connectors** | Shows connected outside services, when your organization has turned them on. |

For more ways to add data, see [Bring in your data](/docs/data/bring-in-your-data).

> [!TIP]
>
> A single message can attach up to 100 files, folder contents included.
> For more, zip them and attach the ZIP.

## 6. Write the request

Include four things:

| Part | What to say |
| - | - |
| **Goal** | The decision, analysis or file you need. |
| **Inputs** | File names, cohorts, organisms, conditions or sources. |
| **Constraints** | A required method, reference build, thresholds or exclusions. |
| **Output** | The files, figures, tables or explanation you expect. |

```text
Compare treatment and control in @counts.csv using the sample labels in
@metadata.csv. Run differential expression with an adjusted p-value cutoff of
0.05. Return a CSV of all results, a labeled volcano plot, and a short methods
summary that states every filtering decision.
```

Press Enter to send. For more patterns, see [How to prompt](/docs/how-to-prompt).

## 7. Follow the work

The task shows BioAgent's progress and tool activity. Expand a step to see
its commands, tool inputs or outputs. **To-dos**, **Results** and
**Compute** open on their own when something new arrives.

You can leave a long task and work elsewhere. In the project sidebar, a
spinner means a task is still working, a filled blue circle means it's
waiting for you, and a circle with an **×** means it failed. To get an
email when it ends, select **+** in the message box, point to **Alerts**
and turn on **Email me when this task ends**.

To answer BioAgent's questions, approve a plan or change direction mid-run,
see [Run a task](/docs/tasks/run-a-task).

## 8. Check the result

Files BioAgent makes appear in the conversation and in **Results**. Open a
file to preview it, or download it to check it on your computer. To change
a result, ask in the same task:

```text
Regenerate the volcano plot with larger labels and annotate the ten genes with
the smallest adjusted p-values. Keep the underlying result table unchanged.
```

Before you rely on important work:

* Open citations and confirm they support the claim next to them.
* Ask BioAgent to state its assumptions, exclusions, software versions and
  parameters.
* Run a [Scientific review](/docs/features/scientific-review) on a finished
  answer.
* Check results yourself before you use them for clinical, regulatory or
  publication decisions.

See [Review and check results](/docs/tasks/review-results).

## FAQs

> [accordion] What happens to the tasks BioAgent started for me?
>
> They're ordinary tasks in your **Quick Tasks** project. Open one from the
> project sidebar to see its progress and results, or keep working in it like
> any other task.

> [accordion] Can I change my coding language or figure format later?
>
> Yes. Select your profile picture at the bottom of the left rail, then
> **Settings**. Under **Personalization**, change **Preferred Coding
> Language** or **Image Output Format**.

> [accordion] Should I use Quick Tasks or make a project?
>
> Use **Quick Tasks** for a one-off question. Make a project for an ongoing
> experiment or dataset, so its tasks can share files and project context.

> [accordion] Do I have to keep the page open while a task runs?
>
> No. You can leave a long task and work elsewhere. Come back from the project
> sidebar to check on it, or turn on an email alert for when it ends.

> [accordion] A panel disappeared from my task. How do I get it back?
>
> You may have removed it with the **×** on its header. Select **Layout** at
> the top of the task and turn the panel's switch back on under **Layout
> Configuration**.

## Related guides

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Answer BioAgent's questions, approve its plan and steer the run.

> [card] [Review and check results](/docs/tasks/review-results)
>
> Open, check and download what BioAgent produced.

> [card] [Bring in your data](/docs/data/bring-in-your-data)
>
> Upload files to a project and attach them to a task.

> [card] [Resources](/docs/features/resources)
>
> Add databases, tools and packages to a message.
