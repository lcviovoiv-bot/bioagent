# Organize your tasks

> Group, rename, move, archive and find tasks in a project, and branch a conversation into a new task

Every project keeps its tasks in the **Tasks** list in the project sidebar.
This page shows how to read that list at a glance, sort tasks into groups,
tidy up finished work, find a past task, and branch a conversation into a new
task without changing the original.

> [!NOTE]
>
> Changing the list (groups, renaming, moving, archiving, deleting) needs edit
> access to the project. If you can only view a project, you can still open,
> sort and filter its tasks.

## Read the task list

Each task in the list starts with a small icon that shows where it stands.
Point to the icon to see the exact status.

| Icon | What it means |
| - | - |
| Spinning circle | BioAgent is still working on the task, or background work for it is still running. |
| Filled blue dot | Something is waiting for you: BioAgent needs your input, or there's a new result you haven't opened (**New result — click to view**). |
| Hollow circle | Nothing new. You've seen the latest result, or the task is paused, queued or pending. |
| Circle with an × | The task failed. |

Tasks that are waiting for your answer are pinned to the top under
**Awaiting input**, whatever group they belong to, so you see them first. The
number next to the heading shows how many are waiting. Select the heading to
fold or unfold the section.

### Sort and filter the list

1. In the **Tasks** header, select the sliders icon (**Task properties**).
2. Point to **Sort** and choose **Last updated** or **Date created**.
3. Point to **Filter**, then **Status**, and select a status to hide or show
   it: **Running**, **Completed**, **Error**, **Paused**, **Queued** or
   **Pending**.

In a project with other people's tasks, **Filter** also has **Created by**,
where you can show or hide each person's tasks.

## Group your tasks

Groups are folders inside the **Tasks** list. Use them to keep the steps of an
analysis together, such as QC, clustering and marker genes.

### Create a group

1. Point to a task and select **⋯** at the end of its row.
2. Point to **Move to group...** and select **New group...**.
3. Type a name in **New task group name**.
4. Select **Create & Move**. The group appears in the list with the task
   inside it.

### Move tasks between groups

* Drag a task onto a group to move it there.
* Or select **⋯** on the task, point to **Move to group...** and choose a
  group.
* To take a task out of its group, choose **Remove from group**, or drag it
  below the line under the groups.

Tasks that aren't in a group are listed below the groups. Select the arrow on
the dividing line to fold them away; it then shows how many more there are.

### Rename, reorder or delete a group

1. Point to the group's name and select **⋯**. You can also right-click the
   name.
2. Choose **Rename**, type the new name and press Enter, or choose **Delete**.

To change the order of groups, drag a group's name up or down. The order is
yours alone: other people in a shared project keep their own order.

Deleting a group doesn't delete its tasks. They move out of the group and stay
in the list.

## Rename, move or remove a task

Select **⋯** at the end of a task's row, or right-click the row, to open its
menu.

| Menu item | What it does |
| - | - |
| **Rename** | Edit the name in place. Press Enter to save or Esc to cancel. |
| **Move to project...** | Move the task to another project you can edit. |
| **Move to group...** | Put the task in a group, or create a new one. |
| **Create a copy** | Start a new task from a copy of this one, up to its last answer. See [Branch a conversation into a new task](#branch-a-conversation-into-a-new-task). |
| **Archive** | Hide the task from the list without deleting it. |
| **Delete** | Remove the task for good. |

### Move a task to another project

You can move a task only when it's paused or finished. While it's running,
**Move to project...** is greyed out and its tooltip reads **Can't move task
right now**. Pause the task or let it finish, then try again.

### Archive a task

Archiving keeps a task but takes it out of your everyday list. You can archive
tasks you created, and any task in a project where you're an Admin.

1. Select **⋯** on the task and choose **Archive**.
2. The task leaves the list and you see **Task archived**.

**Archive** is greyed out while the task is running, waiting for your answer,
or still has a subtask or review running. Point to it to see the reason.

To see archived tasks again, select the sliders icon, point to **Filter**,
then **Status**, and select **Archived**. To bring one back, select **⋯** on
it and choose **Unarchive**.

### Delete a task

1. Select **⋯** on the task and choose **Delete**.
2. In **Delete task**, select **Delete** to confirm.

> [!WARNING]
>
> Deleting a task can't be undone. If you might need the task later, archive it
> instead.

## See all tasks in a table

For a fuller view than the sidebar, open the project's tasks as a table.

1. In the **Tasks** header, select the grid icon (**View All**).
2. The table lists every task in the project with its **Name**, **Status**,
   **Last active** and **Created** date. In a project with other people's
   tasks, it also shows **Created by**.
3. Select a column heading to sort by it. Select it again to reverse the
   order.
4. Select a row to open the task.

The **Status** column sums each task up:

| Status | Meaning |
| - | - |
| **Running** | BioAgent or background work is still running. |
| **Attention** | The task is waiting for your input. |
| **Idle** | Nothing is running. |
| **Archived** | The task is archived. |

To see archived tasks in the table, select **Filter**, point to **Status** and
select **Archived**. Each archived task you can manage then has an
**Unarchive** button.

### See recent tasks across all projects

1. At the top of the project sidebar, select the project name to open the
   project list.
2. At the bottom of the list, select **All recent tasks**.

The table works like the project view and adds a **Project** column, so you
can see where each task lives. Scheduled runs aren't listed here.

## Find a past task

Search finds a task from a word you remember, even when it's only in your
request or in one of BioAgent's answers. It also finds files by name.

> [!NOTE]
>
> On BioAgent Cloud, search is on for everyone. On dedicated and enterprise
> deployments, it depends on your workspace.

### Search tasks, answers and files

1. Press **⌘K** on a Mac or **Ctrl+K** on Windows and Linux. You can also
   select **Search** at the top of the project sidebar.
2. Type in **Find a past task, message, or file**. Search looks through task
   titles, your requests, BioAgent's answers and file names. Before you type,
   it lists your recent tasks.
3. To narrow the results, choose a tab: **All**, **Tasks**, **Files** or
   **Projects**.
4. Use the arrow keys to move through the results. The selected result shows
   a preview with the matching words highlighted.
5. Press Enter, or select a button in the preview, to open the result.

| Result | How it opens |
| - | - |
| Task | **Open at message** jumps to the message that matched. **Open task from newest message** opens the task as usual. If no single message matched, the button reads **Open task**. |
| File BioAgent made | **Open in task** opens its task with the file's preview. |
| File you uploaded | **Open in Drive** opens it in the project's Drive. A file that isn't in a project's Drive downloads instead. |
| Any file | **Download** saves it to your computer. You can also press **⌘D** or **Ctrl+D**. |

When you're in a project, tick **Only this project** to search just that
project. Search remembers your choice. If nothing in the project matches,
select **Search all projects instead**. When there's no exact match, search
shows similar results marked **Similar**. Press **⌘K** or **Ctrl+K** again to
close search.

### Search the task table

The task table filters by name and status. Use it when search isn't on in
your workspace, or to see matching tasks side by side.

1. Open the table: **View All** for one project, or **All recent tasks** for
   every project.
2. Type in **Search tasks...**. The table narrows to tasks whose name matches.
   In **All recent tasks**, the project name counts too, and where the
   **Created by** column shows, so does the creator's name.
3. To narrow further, select **Filter** and hide the statuses you don't need.

If nothing matches, the table reads **No tasks match your filters**. Clear the
search or show the hidden statuses again.

> [!TIP]
>
> Clear task names make tasks easy to find later. Rename a task as soon as you
> know what it's about.

## Branch a conversation into a new task

When you want to try a different direction without changing the original
task, branch it into a new one. The new task gets a copy of the conversation
and its files, in the same project.

### From an answer

1. Under the answer you want to branch from, select **New task from here**.
   While you point to it, a dashed line shows where the copy ends.
2. The button reads **Copying…**, then the new task opens. Carry on there.

Once an answer has branches, it shows **Tasks** instead. Select it to see
**Tasks from this answer**, and choose **Open** next to a task or **New task**
to branch again.

### From the sidebar

1. Select **⋯** on a task and choose **Create a copy**.
2. BioAgent copies the task up to its last answer and opens the copy.

If the task has no answer yet, you see **Nothing to copy yet. This task has no
answer**.

## FAQs

> [accordion] Can I put a task in more than one group?
>
> No. A task belongs to one group at most. To keep the same work in two
> places, branch it with **Create a copy** and move the copy.

> [accordion] What's the difference between archiving and deleting a task?
>
> An archived task is hidden but kept, and you can bring it back with
> **Unarchive**. A deleted task is gone for good.

> [accordion] Does search look inside my files?
>
> No. Search matches file names, plus task titles, your requests and
> BioAgent's answers. To find a file by what's in it, search for the task that
> made it.

> [accordion] Nothing happens when I press ⌘K. Why?
>
> Search may not be on in your workspace. On BioAgent Cloud it's on for
> everyone; on dedicated and enterprise deployments, ask your administrator.
> Meanwhile, use **Search tasks...** in the task table.

> [accordion] Why can't I move or archive a task?
>
> Running work blocks both. Pause the task or let it finish, answer any
> question it's waiting on, then try again. Point to the greyed-out item to
> see the reason.

> [accordion] Does branching a task change the original?
>
> No. The new task gets its own copy of the conversation and files. Anything
> you do there leaves the original as it was.

## Related guides

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Start a task, answer BioAgent's questions and steer the run.

> [card] [Review and check results](/docs/tasks/review-results)
>
> Find a task's files, check its sources and code, and follow up.

> [card] [Projects and Drive](/docs/features/projects-and-drive)
>
> Organize related tasks, files and results in projects.

> [card] [Collaboration](/docs/features/collaboration)
>
> Share a project and choose what each person can do.
