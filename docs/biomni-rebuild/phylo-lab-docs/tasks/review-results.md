# Review and check results

> Find a task's files, check the sources and code behind an answer, get a scientific review, and record what you learned

When a task finishes, BioAgent leaves you an answer and the files it made. This
page shows how to find those files, check where the answer came from, ask for a
second opinion, keep notes, and follow up on what you found.

## Find and download results

Every file a task creates appears in the **Results** panel on the right of the
task. Folders are listed first, then files.

If you don't see **Results**, select **Layout** in the task header and turn on
**Results**. If a file you expect is missing, select **Refresh results from
storage** (the refresh icon in the Results header).

### Filter the list

1. Select **Filter files...** at the top of Results.
2. Type part of a file name. The list narrows to matching files and folders.
3. To show everything again, select the **×** in the filter box.

The filter looks only at the folder you are viewing. Open a folder first to
filter inside it.

### Download files

* **One file:** select the download icon on the file's row.
* **Several files or folders:** tick their checkboxes. A bar shows how many are
  selected. Select **Download ZIP**. The selection clears once the download
  starts.
* **Everything:** open the **Download** menu in the Results header and choose
  **All as ZIP**.

## Open results beside the chat

### Open a file

1. In Results, select a file name. Names you can preview are underlined when
   you point at them.
2. The file opens in a tab next to the chat. Tables, spreadsheets, images,
   PDFs, Word and PowerPoint files, Markdown, notebooks, HTML pages and
   charts, code and text all open in the app.
3. Open more files to add more tabs. To close them all, select **Close all
   tabs** (the **×** at the right end of the tab bar).

Molecule and genomics files open in their own viewers. See
[Work with molecules](/docs/features/chemical-structures) and
[View genomics and imaging files](/docs/viewers/genomics-and-imaging).

The tab header has **Download**. Text, code and Markdown files also have
**Copy**, which copies the file's contents.

If a name isn't underlined, pointing at it shows **Preview not available for
this file type**. Download the file instead.

### Open a report

When a task writes a report, the answer ends with a card for it (**Click to
view full report**). Select the card to open the report in a tab beside the
chat. A slide deck opens the same way, in its own tab; see
[Edit slides and figures](#edit-slides-and-figures).

To save a Markdown report in another format:

1. In the report's tab, select **Export**.
2. Choose **Save as Word**, **Save as PDF** or **Save as HTML**.

**Save as PDF** opens your browser's print dialog. Choose to save as PDF there.
You can also export from Results: select the export icon on a Markdown file's
row.

### View a plot full screen

1. Open the image file in a tab.
2. Select the image (**Click to enlarge**). It opens full screen.
3. If the task made other images, use the arrows to move between them. Close
   the view with the **×** in the top-right corner.

## Check the sources

When an answer draws on papers, websites or files, it shows small source chips
in the text. A chip shows the journal name for a paper, the website for a web
page, or the file name for a file. When several sources sit together, one chip
shows the first with a count, such as **+2**.

### Preview a source

1. Point at a chip. A card shows the journal and year (or the website), the
   title and the authors.
2. Select the entry in the card to open the source in a new browser tab.

If the source is a file from this task, it opens in a tab beside the chat
instead.

### See every source in one list

1. Under the answer, select the **sources** button (for example, **4
   sources**).
2. The **References** list opens. Sources are numbered in the order the answer
   first cites them. Only sources cited in the text are listed.
3. Select an entry to open it, or select **Copy** to copy the whole numbered
   list.

> [!TIP]
>
> Open the sources behind the claims that matter most to you. For important work,
> follow the
> [review checklist](/docs/features/scientific-review#review-checklist-for-important-work).

## Check the code

Every step BioAgent took is recorded, including the code it ran. The steps sit
between your message and BioAgent's answer.

1. Select **Show traces** above the answer. The list of steps opens.
2. Select a step. Its details open in a tab beside the chat, titled with the
   step's description.
3. Read the **Input** card to see what the step ran. Select the copy icon to
   copy the code. For notebook steps, each cell is marked **Insert**,
   **Replace** or **Delete** and shows its code.
4. Scroll to the **Output** card to see what came back, including printed text
   and plots. For literature, web and database searches, the output lists the
   sources the search found.

To jump from a file to the step that made it, select **View source in trace**
(the target icon) on the file's row in Results.

### Read and download the notebooks

The code BioAgent runs is saved as Jupyter notebooks (`.ipynb`) in the
**execution\_trace** folder in Results. Select a notebook to read its cells and
outputs beside the chat.

To keep a copy, open the **Download** menu in the Results header and choose
**Execution Trace**. You get a ZIP file with the task's notebooks. The option is
available once the task has run code.

## Run a scientific review

A scientific review asks a separate reviewer agent to critique the latest
answer.

1. Under the latest answer, select **Review**.
2. A **Conducting scientific review\...** card shows progress. The message box
   in this task is paused until the review finishes, so work in another task
   meanwhile, or select **Stop** to cancel the review.
3. When it finishes, a **Scientific Review** box appears below the answer with
   four tabs: **Approach**, **Materials**, **Hallucinations** and
   **Limitations**. Any sources the reviewer used are listed under the tabs.

**Review** appears only on the latest answer, once BioAgent has finished. For
automatic reviews and how to use the findings, see
[Scientific review](/docs/features/scientific-review).

## Rate and take notes

### Rate an answer

1. Under the answer, select the thumbs up or thumbs down.
2. A dialog asks **What made this a successful result?** (or **What went wrong
   here?**). Choose one or more reasons. You can also add details in the text
   box.
3. Select **Submit**.

Your rating is saved as soon as you select the thumb. The reasons add detail.

You can also rate a single step: open it from **Show traces** and use the
thumbs on its **Output** card.

### Take notes

Use **Notes** to keep your own notes next to the analysis, such as follow-up
experiments.

1. In the panel on the right, select the **Notes** header to expand it.
2. Select inside the notes area and type. Markdown is supported.
3. Notes save on their own. The header shows **Saving...**, then **Saved** with
   the time.

If BioAgent has written its own notes for the task, you'll see two tabs: **Agent
Notes** and **My Notes**. **Agent Notes** opens first. Select **My Notes** to
type your own.

If you don't see **Notes**, select **Layout** in the task header and turn on
**Notes**.

## Follow up on a result

### Ask about a passage in a report

1. Open a Markdown or Word report that this task created.
2. Select the text you want to ask about. A **Quote** button appears next to
   it.
3. Select **Quote** and type a question or a change you want.
4. Press Enter or select **Send**.

BioAgent gets your comment together with the exact passage and where it sits in
the report, so it knows what to look at or change.

### Start a new task from an answer

Use this to try another direction without changing the original task.

1. Under an answer, select **New task from here**.
2. BioAgent copies the conversation up to that answer, and its files, into a new
   task and opens it.

Once you have started a task from an answer, that answer shows **Tasks**
instead. Select it to open those tasks or start another with **New task**. A
suggested follow-up question can also go to a new task with **Ask in a new
task**.

## Edit slides and figures

Slide decks and SVG figures open as editable files beside the chat. Fix wording,
labels and colors yourself, without downloading the file or asking BioAgent to
redo the work.

> [!NOTE]
>
> On BioAgent Cloud, slide and figure editing is on for everyone. On dedicated and
> enterprise deployments, it depends on your workspace.

### Open and present a deck

1. In **Results**, select the deck file (its name ends in `.deck.html`). The
   deck opens in a tab beside the chat, with its slides and speaker notes.
2. To show it full screen, select **Present**.

### Edit slide text

1. Select **Edit** (the pencil icon). The edit panel takes the place of the
   chat.
2. Double-click text on a slide and type to change it.
3. To change a title's or label's look, select it and use **Color**, **Size**
   and the other fields in the edit panel.
4. Use **Undo** and **Redo** as you go, then select **Save**. Select **Done**
   to go back to the chat.

You can edit once BioAgent has finished working in the task. Saving keeps your
changes as a new version of the file, and BioAgent works from that version when
you ask for more changes.

### Comment on a slide

1. Select **Comment** (the speech bubble).
2. Select the part of the slide you mean, such as a finding or a chart title.
3. Type what you want, for example "Add the replicate count to this finding",
   and press Enter or select **Send**.

Your comment goes to the chat with the selected element attached, so BioAgent
knows exactly which part of the slide to change.

### Export a deck

1. In the deck's tab, select **Export**.
2. Choose **PowerPoint (.pptx)** or **PDF (print dialog)**.

**PDF (print dialog)** opens your browser's print dialog. Choose to save as PDF
there. If PowerPoint can't keep something exactly as it looks, BioAgent tells you
what was simplified.

### Edit a figure

1. In **Results**, select an `.svg` file. It opens in a tab beside the chat.
2. Select **Edit** (the pencil icon) at the top of the tab.
3. Select a label and change its wording in the **Text** field, or its
   **Color** and **Size**. Select a shape to change its **Fill** or
   **Outline**. Drag an element to move it.
4. Select **Save**, then **Done**.
5. To save a copy, open **Download** and choose **SVG** or **PNG (300 DPI)**.

Some large plots draw their points as an embedded image. Those points can't be
picked or recolored in the editor; ask BioAgent to change them instead.

## FAQs

> [accordion] Why did a source open in a new browser tab?
>
> Papers and web pages open on their own site in a new browser tab. Only
> sources that are files from the task open in a tab beside the chat.

> [accordion] I closed the feedback dialog without submitting. Was my rating saved?
>
> Yes. The thumbs up or down is saved when you select it. The dialog only
> adds reasons.

> [accordion] How do I get a report as a Word file or PDF?
>
> Open the Markdown report, select **Export**, and choose **Save as Word** or
> **Save as PDF**. For a PDF, choose to save as PDF in your browser's print
> dialog.

> [accordion] Can I change or remove a rating?
>
> Select the same thumb again to remove your rating. If you added reasons,
> confirm with **Delete feedback**. You can then choose the other thumb.

> [accordion] Why can't I edit a slide or figure?
>
> Editing opens once BioAgent has finished working in the task. To save
> changes, you also need edit access to the project; viewers can look at a
> deck or figure but not change it.

## Related guides

> [card] [Scientific review](/docs/features/scientific-review)
>
> Run reviews, turn on automatic review and act on the findings.

> [card] [Verifying AI-generated content](/docs/support/verifying-ai-generated-content)
>
> Check whether a file or text came from BioAgent.

> [card] [Share results with colleagues](/docs/teams/share-results)
>
> Share what a task found with your team.

> [card] [Projects and Drive](/docs/features/projects-and-drive)
>
> Keep files and results organized across tasks.
