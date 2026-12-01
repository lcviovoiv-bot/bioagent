# Import from cloud storage

> Bring files into a project from connected drives or public links

Cloud imports copy files from Google Drive, Dropbox, Box or a public link into
the current project. Use them when your data already lives in cloud storage.
For uploads from your computer, see
[Bring in your data](/docs/data/bring-in-your-data).

> [!NOTE]
>
> Import from cloud storage is available only when it's enabled for your
> workspace. The sources you see depend on your plan and workspace.

## Import from a connected drive

1. In a task, select **+** in the message box.
2. Point to **Import from cloud storage** and choose **Google Drive**,
   **Dropbox** or **Box**.
3. The first time you choose a provider, sign in to it in the window that
   opens, then select **Select Files**. After that, the provider's file picker
   opens directly.
4. Choose the files or folders to import.
5. Select **Import**. The button shows how many files you chose.
6. Wait for the import to finish before you ask BioAgent to use the files.

## Import by link

1. In a task, select **+** in the message box.
2. Point to **Import from cloud storage** and choose **By link**.
3. Paste a supported link.
4. Select **Import**.
5. Wait for the import to finish before you ask BioAgent to use the files.

The link form accepts these links:

| Source | Link to paste |
| - | - |
| Google Drive | A public link |
| Dropbox | A shared link |
| S3 | A presigned URL |
| S3 bucket | A public bucket URL (`s3://` or `https://`) |

## What happens to imported files

Imported files are copied into BioAgent-managed project storage. They then behave
like other project files: authorized project members can browse, preview,
download and attach them according to their project role.

> [!NOTE]
>
> A cloud import is a copy. Updating the source file later does not
> automatically update the imported project file.

## Choose the right option

| Goal | Use |
| - | - |
| Work on a stable copy inside a project | Cloud import |
| Attach a local file or folder | **Upload files** or **Upload folder** |
| Keep generated output with the task | Results |

## FAQs

> [accordion] I don't see Import from cloud storage in the + menu. Why?
>
> Cloud imports appear only when they're enabled for your workspace and you
> can upload files. If you can't see the option, upload the files from your
> computer instead.

> [accordion] If I change the file in Google Drive, does BioAgent see the change?
>
> No. An import is a copy. To use the new version, import the file again.

> [accordion] How many files can I import at once?
>
> Up to 100 files at a time, and up to 20 links per import. A single file
> can't be larger than 100 GB. For more files, zip them and import the
> archive.

> [accordion] The sign-in window didn't open. What should I check?
>
> Your browser may be blocking pop-ups. Allow pop-ups for this site, then
> choose the provider again.

## Related guides

> [card] [Bring in your data](/docs/data/bring-in-your-data)
>
> Upload files from your computer and attach them to a task.

> [card] [Projects and Drive](/docs/features/projects-and-drive)
>
> Where project files live and how to organize them.

> [card] [Connectors](/docs/features/connectors)
>
> Connect the outside tools BioAgent can use.
