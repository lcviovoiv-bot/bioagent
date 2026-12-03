# Collaboration

> Share a project with members of your workspace and choose what each person can do

Share a project when you want colleagues in your workspace to work in it with
you. You can share with selected members or with the whole workspace. Sharing
includes the project's tasks, files, results, notes, Drive content and other
project-owned resources. To show a single task to someone, including people
outside your workspace, use a read-only replay link instead: see
[Share results with colleagues](/docs/teams/share-results).

> [!NOTE]
>
> Project sharing is available in Team and Enterprise workspaces. In a personal
> workspace, projects stay private.

## Access levels

| Role | What it allows |
| - | - |
| **Viewer** | Read tasks, files, notes and results |
| **Editor** | Create tasks, continue chats handed to them, upload files and change project content |
| **Admin** | Manage access and project settings, and delete the project when deletion requirements are met |

Access is checked against current workspace membership.

## Share a project

You need to be a project Admin.

1. In the project sidebar, select **Share**.
2. Under **This project**, type a name in **Search workspace members** and pick
   the person.
3. Choose **Viewer**, **Editor** or **Admin**.
4. Select **Add**.

### Share with the whole workspace

Under **Team access**, choose **Everyone Viewer** or **Everyone Editor**.
Choose **Only people invited** to go back to named members only. Admin access
must be given to an individual member.

Workspace admins control this with **Allow members to share projects with the
entire workspace** in **Settings → Permissions**. When it's off, only workspace
admins and owners can share a project with everyone.

## Work in a shared project

* Viewers can open and download files they have access to, but can't start
  compute or change project content.
* Editors can create their own tasks and add files, but can't change sharing
  or project-wide instructions.
* Tasks show their creator and the person with chat access.
* Project files and results follow the project's access level.
* Every member can see the project context, custom instructions and auto
  attached skills. Only Admins can edit them; see
  [Projects and Drive](/docs/features/projects-and-drive#project-settings).

## Private and shared tasks

In a shared project, each task is either **Private** or **Shared**. The project
sidebar lists them in separate tabs.

* New tasks start private. Only you can see a private task. Other project
  members, including project and workspace Admins, can't.
* To choose before you start a task, use the **Private | Shared** switch in the
  message box on the project page.
* To change a task you created, open its menu in the sidebar and select
  **Share with project** or **Make private**.

## Hand off chat access

Every task has one person with chat access who can send messages and control
it. Several members can't send messages in the same task at the same time.
Hand-off is labeled **Beta** in the app.

1. Wait for the current response to finish.
2. In the task header, select **Hand off**, next to **Share**.
3. In **Search project collaborators**, pick an Editor or Admin of the project.
4. Select **Hand off chat access**.

The person you choose gets chat access, and you become read-only straight
away. Session notes and creator attribution stay with the task's creator.

* You can hand off only a shared task in a shared project. In a project that
  isn't shared, **Hand off** is disabled and explains why.
* A task that has been handed off stays shared.
* If the person with chat access is no longer available, a project Admin can
  reassign it.

> [!WARNING]
>
> Removing a member's project access stops future access but doesn't delete work
> they created. Project deletion is blocked while other members still own project
> tasks or files, or while compute and billing activity is unsettled.

## FAQs

> [accordion] Can project Admins see my private tasks?
>
> No. Only you can see a private task. Other project members, including
> project and workspace Admins, can't.

> [accordion] Can two of us chat in the same task at once?
>
> No. One person has chat access at a time. Use **Hand off** to pass it to
> another Editor or Admin when the current response finishes.

> [accordion] Why is Hand off greyed out?
>
> You can hand off only a task in a shared project, and only after the
> current response finishes. Hover over the button to see the reason.

> [accordion] What happens to someone's work when I remove them from a project?
>
> They lose access from then on, but the work they created isn't deleted.

> [accordion] How do I show a result to someone outside my workspace?
>
> Create a read-only replay link for the task. See
> [Share results with colleagues](/docs/teams/share-results).

## Related guides

> [card] [Share results with colleagues](/docs/teams/share-results)
>
> Share one task as a read-only replay link.

> [card] [Projects and Drive](/docs/features/projects-and-drive)
>
> Organize tasks and files, and set project-wide instructions.

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Start a task and follow it to the result.
