# Work with molecules

> View, draw, and edit small molecules, and inspect protein and ligand structures in 3D

BioAgent renders 2D structures for compound libraries, lets you draw molecules with the embedded Ketcher editor, and opens protein and ligand files in a 3D structure viewer. For genome tracks, plasmid maps, and pathology slides, see [View genomics and imaging files](/docs/viewers/genomics-and-imaging).

## View a compound series

| File | How it opens |
| - | - |
| `.sdf` | As a **2D table**, **2D grid**, or **3D structure** |
| `.csv`, `.tsv`, `.smi`, `.smiles` | SMILES columns are automatically detected and rendered in place |
| `.mol` | Opens in the 3D viewer by default; enables Ketcher 2D+3D preview when `enableKetcherPreviews` is active |
| `.ket`, `.rxn`, `.cdxml`, `.cml` | Opens in Ketcher preview when `enableKetcherPreviews` is active, or falls back to plain text |
| `.pdb`, `.pdbqt`, `.cif`, `.mmcif`, `.mmtf`, `.mol2`, `.xyz` | Opens in the 3D structure viewer |

## Draw and edit structures

1. Open **Draw molecule** from the task composer, or click **Edit molecule** inside a supported result preview.
2. Draw or update the structure in Ketcher (exported strictly as V2000 molblock).
3. Choose **Save changes** (select which companion columns to retain under **Keep values**) or **Add as new molecule** to append without modifying existing rows.
