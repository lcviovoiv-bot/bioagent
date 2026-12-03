# Bring in your data

> Upload files to a project, find and preview them, and attach them to a task

BioAgent works on the files you give it. Upload your data to a project once, then
attach it to any task in that project. You can also add files straight from the
chat while you write your question.

## Upload files to your project

Each project has a **Drive** that holds its files. It sits below the task list
in the project sidebar. You can upload any type of file.

### Upload files or a folder

1. Open your project.
2. In the **Drive** header, select **+ Upload**.
3. Choose **Upload Files** or **Upload Folder**, then pick what you want from
   your computer.

A folder keeps its subfolders. You can also drag files or folders from your
computer onto the Drive list.

An **Uploading** panel in the bottom-right corner shows each file's progress.
A folder shows as one item that counts its files as they finish. You can keep
working while files upload. When the batch is done, the new files and folders
appear in the Drive list.

> [!NOTE]
>
> You need Editor or Admin access to upload to a shared project. Viewers can
> browse and preview files but not add them.

### Organize on the full-page Drive

Select the grid icon (**View All**) in the **Drive** header to open the
full-page Drive. From there you can:

* Select **Upload**, then **Upload files** or **Upload folder**.
* Drag files onto the page. Let go when you see **Drop files here to upload**.
* Select **New folder** to create a folder in the one you're viewing.

### Find a file

* To search the sidebar list, select the search icon in the **Drive** header
  and type part of a file or folder name.
* On the full-page Drive, type in **Search files...** to search the current
  folder and every folder inside it. A **Location** column shows where each
  match lives. Select a match to jump to its folder.

### Preview without downloading

Select a file to open its preview. From the sidebar, the file opens next to the
chat if a task is open. Otherwise it opens in the full-page Drive, in a panel on
the right:

* Drag the panel's left edge to make it wider or narrower.
* Select **Full Screen** for a larger view, and **Exit Full Screen** to go back.

CSV and TSV files open as a table. Large tables show their first 100 rows; to
see the rest, download the file.

To download, rename, move or delete a file, use the **⋮** menu on its row in the
full-page Drive, or right-click it in the sidebar.

When you're ready to ask a question, select **+ Task** in the sidebar's task
list. It opens a new task in the same project.

## Attach files to a task

You can attach files that are already in BioAgent, upload new ones from the chat,
or drop or paste them into the message box.

### Add data from the chat

Select **+** in the message box (its tooltip reads **Files, resources, skills
and more**). The file options are at the top of the menu:

* **Upload files** and **Upload folder** add files from your computer.
* **My files in BioAgent** attaches files that are already in your project.

The same menu has more ways to give BioAgent context:

* **Draw molecule** lets you sketch a structure and attach it. See
  [Work with molecules](/docs/features/chemical-structures).
* **Resources** and **Skills** point BioAgent at a database, tool or workflow. See
  [Resources](/docs/features/resources) and [Skills](/docs/features/skills-and-capabilities).

### Reuse files already in BioAgent

1. Select **+**, then **My files in BioAgent**.
2. Find your files:
   * **Recents** shows the project's newest uploads, from every member.
   * **Drive** lets you browse the project's folders.
   * Or type in **Search in BioAgent** to search by name.
3. Select a file. To pick several, hold **⌘** (Mac) or **Ctrl** (Windows) and
   select each file. Hold **Shift** to pick a range.
4. Select **Attach**. The button shows how many files you picked, for example
   **Attach (2)**.

You can also double-click a file to attach it right away. Each attached file
appears as a chip near the message box. Images and single-molecule SMILES files
show a small preview. Select the **×** on a chip to remove it.

### Drop or paste files on the chat

Drag files or a folder from your computer onto the message box. When you see
**Drop files here**, let go. A folder becomes one chip that shows how many files
it holds.

You can also drag a file or folder from the sidebar **Drive** onto the message
box. A folder from the sidebar attaches each of its files.

To add an image such as a screenshot, paste it into the message box. It's
attached like an upload. Pasted text, including cells copied from a
spreadsheet, stays as plain text in your message.

> [!NOTE]
>
> You can add up to 100 files from your computer to one message. For more, zip
> them and attach the zip file.

### Ask with your data attached

Type your question and send it. For example:

```text
Using the attached counts and sample sheet, which genes respond to dexamethasone?
```

Files you add from your computer start uploading right away. The send button
shows a spinner until they finish, and you can send once they're done. Your
message shows the names of the attached files, and you can select a name to
preview that file.

> [!TIP]
>
> Files you upload from the chat are saved to the project's Drive too. Next time,
> find them under **My files in BioAgent** instead of uploading them again.

## FAQs

> [accordion] Do I need to upload a file again for each task?
>
> No. Upload it to the project once. In any task in that project, select
> **+**, then **My files in BioAgent**, and attach it.

> [accordion] Can I use a file from a different project?
>
> **My files in BioAgent** shows the current project's files only. To use a
> file from another project, move it: right-click it in that project's
> sidebar **Drive** and choose **Move**. Open the project you want, then
> select **Move here**. The file leaves its old project.

> [accordion] Why can't I upload to this project?
>
> In a shared project, you need Editor or Admin access to upload. Ask a
> project Admin to change your access. See
> [Collaboration](/docs/features/collaboration).

## Related guides

> [card] [Projects and Drive](/docs/features/projects-and-drive)
>
> How projects organize tasks, files and results.

> [card] [Work with molecules](/docs/features/chemical-structures)
>
> Preview molecule files and draw molecules for a message.

> [card] [Review and check results](/docs/tasks/review-results)
>
> Find, preview and download what BioAgent produced.

> [card] [How to prompt](/docs/how-to-prompt)
>
> Write questions that get better answers from your data.
