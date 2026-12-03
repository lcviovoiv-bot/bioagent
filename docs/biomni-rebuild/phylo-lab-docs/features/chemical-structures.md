# Work with molecules

> View, draw and edit small molecules, and inspect protein and ligand structures in 3D

BioAgent draws 2D structures for molecule libraries, lets you draw molecules to
send to a task or add to a result file, and opens protein and ligand files in
an interactive 3D viewer, so you can check a docking pose next to the chat. For
genome tracks, plasmid maps and histology slides, see
[View genomics and imaging files](/docs/viewers/genomics-and-imaging).

> [!TIP]
> BioAgent supports interactive Ketcher 2D structure preview and editing for `.ket`, `.rxn`, `.cdxml`, `.cml`, and `.mol` files, alongside 3D Mol* structure inspection for `.pdb`, `.cif`, `.xyz`, and `.pdbqt` files.

## View a compound series

Open a supported file to see its structures.

| File | How it opens |
| - | - |
| `.sdf` | As a **2D table**, a **2D grid** or a **3D structure** |
| `.csv`, `.tsv`, `.smi` | SMILES columns are drawn in place. BioAgent detects structure columns, and you can choose which columns are drawn. |

Large libraries are split into pages.

## Edit and add structures

You can edit SDF, CSV, TSV and SMI files that a task generated, from their
preview.

### Add a molecule

1. Open the file's preview.
2. Select **Add molecule**.
3. Draw the structure and select **Add**.

The new structure goes at the end of the file. Only the structure is added;
other columns stay empty.

### Change a molecule

1. Open the structure in the editor. In the table, select the pencil on a
   structure. In the grid, open the tile menu and choose **Edit molecule**.
2. Change the structure.
3. Choose how to save it:

| Option | What it does |
| - | - |
| **Save changes** | Replaces the structure. Other values in that row are left out unless you tick them under **Keep values**, because they may not describe the new structure. |
| **Add as new molecule** | Adds the edited structure to the end of the file and leaves the original unchanged. |

### Delete a molecule

1. Open the row or tile menu.
2. Select **Delete**.

Saving changes and deleting both show an **Undo** option.

> [!NOTE]
>
> Editing is available for task result files up to 25 MB, once the agent has
> finished. A file must keep at least one molecule. Files in shared replays and
> project files outside a task's results can be previewed but not edited.

## Draw a molecule for a message

1. Select **+** in the message box.
2. Choose **Draw molecule**.
3. Draw the structure.
4. Select **Add**.

The drawing is saved as a SMILES (`.smi`) file in the project's
`drawn-molecules-input` folder and attached to your message. The message box shows
the structure so you can check it before sending. Add one molecule at a time.

## View 3D protein and ligand structures

Structure files, such as a docking pose or a predicted protein, open in the Mol\*
3D viewer. Open the file from the task's results to see it beside the chat.

| Format | File | How it opens |
| - | - | - |
| PDB | `.pdb` | In 3D |
| mmCIF | `.cif`, `.mmcif` | In 3D |
| AutoDock PDBQT | `.pdbqt` | In 3D |
| Tripos MOL2 | `.mol2` | In 3D |
| MDL Molfile | `.mol` | In 3D |
| MMTF | `.mmtf` | In 3D |
| SDF | `.sdf` | As a 2D table. Choose **3D structure** to see the molecules in 3D. |

### Look around the structure

* Drag to rotate the structure and scroll to zoom into a binding site.
* Select **Reset camera** (top right of the viewer) to return to the starting
  view.
* Select **Fullscreen** to fill the browser window with the viewer, and **Exit
  fullscreen** to go back.

The bar under the viewer shows the file's format and name.

> [!NOTE]
>
> Structure files up to 100 MB open in the viewer; download larger files to view
> them locally. The **3D structure** view is offered for SDF files with up to
> 5,000 molecules.

## FAQs

> [accordion] Which files can I open in 3D?
>
> PDB (`.pdb`), mmCIF (`.cif`, `.mmcif`), AutoDock PDBQT (`.pdbqt`), MOL2
> (`.mol2`), Molfile (`.mol`) and MMTF (`.mmtf`) files open straight in the
> 3D viewer. SDF files open as a 2D table, and **3D structure** switches to
> the 3D viewer for files with up to 5,000 molecules. SMILES in CSV, TSV and
> SMI files have no 3D coordinates, so they show as 2D drawings only.

> [accordion] My structure won't load in 3D. What can I do?
>
> If the viewer shows **Failed to load preview**, check that WebGL, which the
> 3D viewer needs, is turned on in your browser, then refresh the page. If it still fails, the file may be damaged or in a format
> the viewer can't read. Download it to check it in another tool.

> [accordion] Why can't I edit this molecule file?
>
> You can edit only task result files up to 25 MB, and only once the agent
> has finished. Files in shared replays and project files outside a task's
> results open as previews only.

> [accordion] I replaced a structure. Where did the other values in the row go?
>
> **Save changes** leaves out the row's other values unless you tick them
> under **Keep values**, because they may not describe the new structure. To
> keep the original row as it was, use **Add as new molecule** instead.

> [accordion] I deleted the wrong molecule. Can I get it back?
>
> Yes. Select **Undo** when it appears after you delete. A file must keep at
> least one molecule, so you can't delete the last one.

## Related guides

> [card] [View genomics and imaging files](/docs/viewers/genomics-and-imaging)
>
> Open variants, reads, plasmid maps and slides in built-in viewers.

> [card] [Review and check results](/docs/tasks/review-results)
>
> Find, open and download the files a task produces.

> [card] [Bring in your data](/docs/data/bring-in-your-data)
>
> Add your own molecule libraries and other files.

> [card] [Projects and Drive](/docs/features/projects-and-drive)
>
> Where project files and task results live.
