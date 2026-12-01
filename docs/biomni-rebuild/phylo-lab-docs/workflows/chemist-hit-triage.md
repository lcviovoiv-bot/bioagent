# Chemist: profile and rank a compound series

> Turn a short SMILES list into a ranked table of physicochemical properties that you have checked, corrected and exported for your team

This walkthrough is for medicinal chemists who want a quick property profile of
a small compound series. You'll end up with a ranked table of drawn structures,
one corrected entry, a look at a structure in 3D, a clear view of how each value
was computed, and a summary your team can read.

The example uses four approved kinase inhibitors as public data: gefitinib,
erlotinib, lapatinib and imatinib. Swap in your own series when you're ready.

## 1. Paste the series and ask for a profile

In your project, select **+ Task** to open a new task. Paste the SMILES into
the message box, one compound per line with its name, and say which
properties you want and how to rank them. Asking for an SDF file as well
lets you browse the results as structures later.

```text
Calculate MW, cLogP, H-bond donors, H-bond acceptors and TPSA for these
compounds, and check each one against Lipinski's rule of five. Rank them in
a table by number of Lipinski violations, then by TPSA. Save the results as
a CSV and an SDF file.

gefitinib  COc1cc2ncnc(Nc3ccc(F)c(Cl)c3)c2cc1OCCCN1CCOCC1
erlotinib  COCCOc1cc2ncnc(Nc3cccc(c3)C#C)c2cc1OCCOC
lapatinib  CS(=O)(=O)CCNCc1ccc(o1)-c1ccc2ncnc(Nc3ccc(OCc4cccc(F)c4)c(Cl)c3)c2c1
imatinib   Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1
```

Press Enter to send. See [Run a task](/docs/tasks/run-a-task#ask-a-question-with-your-data).

## 2. Review the plan

If BioAgent writes a plan first, it appears as a card in the chat. Check that
it uses the properties you named, the ranking order you asked for and the
file formats you want. If something is off, type the change in the message
box and BioAgent sends back a revised plan. When it looks right, select
**Yes, proceed with the plan**.

See [Run a task](/docs/tasks/run-a-task#review-and-approve-the-plan).

## 3. Browse the results as structures

When the run finishes, open the SDF file from the task's results. It opens
beside the chat as a **2D table**, with each structure drawn next to its
computed values. Switch to **2D grid** to scan the series by eye, and check
that every drawing matches the compound you meant. The CSV file draws its
SMILES column in place too.

See [Work with molecules](/docs/features/chemical-structures#view-a-compound-series).

## 4. Fix a structure

If one entry is wrong, for example a pasted SMILES with a missing group,
open it in the editor: select the pencil in the table, or choose
**Edit molecule** from the tile menu in the grid. Correct the structure,
then choose **Save changes** to replace it or **Add as new molecule** to
keep the original. The computed values aren't carried over unless you tick
them under **Keep values**, so ask BioAgent to recalculate the edited row.

```text
I corrected lapatinib in the SDF. Recalculate its properties and update
the ranking.
```

You can also add a compound with **Add molecule**. See
[Work with molecules](/docs/features/chemical-structures#edit-and-add-structures).

## 5. Open a structure in 3D

To see one of the compounds bound to its target, attach an example structure
file, such as a public PDB entry of a kinase domain with one of the drugs
bound. Select **+** in the message box and choose **Upload files**. Once
the file is in your project, select it in the sidebar to open it beside
the chat. PDB, PDBQT, CIF and MOL2 files open in the 3D
viewer, where you can drag to rotate and scroll to zoom into the binding
site. For the series itself, choose **3D structure** on the SDF file.

See [Bring in your data](/docs/data/bring-in-your-data#attach-files-to-a-task)
and [Work with molecules](/docs/features/chemical-structures#view-3d-protein-and-ligand-structures).

## 6. Check how a value was computed

Before you share the table, confirm how the numbers were made. Select
**Show traces** above the answer and open the step that calculated the
properties. Its **Input** card shows the code, including which toolkit and
which cLogP and TPSA methods were used. To jump from a file straight to the
step that wrote it, select **View source in trace** on the file's row in
Results.

To keep the code with your records, open **Download** in Results and choose
**Execution Trace**. See [Review and check results](/docs/tasks/review-results#check-the-code).

## 7. Get a second opinion

Under the latest answer, select **Review** to have a second agent critique
the result, for example whether the property choices and the ranking suit
your question. Read its findings and follow up on anything it flags.

See [Scientific review](/docs/features/scientific-review).

## 8. Export a summary

Ask BioAgent to write up what you found.

```text
Write a one-page report with the ranked table, the structures, which
compounds break any Lipinski rule and why, and the methods used for each
property.
```

Open the report card, read it, and select a passage and choose **Quote** to
ask about or change it. When it's ready, select **Export** and choose
**Save as Word** or **Save as PDF**. See
[Review and check results](/docs/tasks/review-results#open-a-report).

## FAQs

> [accordion] Can I upload a file instead of pasting SMILES?
>
> Yes. Put the SMILES in a `.smi`, `.csv` or `.sdf` file and attach it with
> **+** and **Upload files**, or **My files in BioAgent** if it's already in
> your project. Then ask for the same profile. See
> [Bring in your data](/docs/data/bring-in-your-data).

> [accordion] Why did my values disappear after I edited a structure?
>
> **Save changes** leaves out the row's other values unless you tick them
> under **Keep values**, because they may not describe the new structure. Ask
> BioAgent to recalculate the edited row, or use **Add as new molecule** to keep
> the original row as it was.

> [accordion] Which method did BioAgent use for cLogP?
>
> It depends on the run. Open **Show traces** and read the **Input** card of
> the step that calculated the properties to see the exact code. If you need a
> specific method, name it in your request.

## Related guides

> [card] [Work with molecules](/docs/features/chemical-structures)
>
> View, draw and edit small molecules, and see structures in 3D.

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Start a task, approve its plan and pick up the result.

> [card] [Review and check results](/docs/tasks/review-results)
>
> Check the code behind an answer and export a report.

> [card] [Scientific review](/docs/features/scientific-review)
>
> Ask a second agent to critique a completed response.
