> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Structure Editing

> Change a protein or nucleic acid structure by describing the edit in a task

BioAgent can produce a modified structure from a file you attach: substitute a residue, remove a domain, add a tag, rebuild a missing loop, or prepare a model for a downstream prediction. You describe the change in words, and the agent applies it with the modeling tools enabled in your workspace and returns a new structure file.

The description is the interface. BioAgent has **no visual structure editor** today — no 3D canvas where you click an atom, drag a residue, or draw a mutation. Every edit is a text instruction, and an instruction is only as good as the residue numbering and chain identifiers behind it. Most failed edits fail here, not in the modeling.

## Write an edit that cannot be misread

Attach the structure with `@`, then name the chain, the residue, and the exact change. Ask the agent to repeat the edit list back before it runs anything.

```text theme={null}
Using @7XYZ.pdb, mutate chain A residue 45 from alanine to valine.
There are no insertion codes and no missing residues in that region.
Echo the edit list back first, then run it and tell me which tool and
parameters you used.
```

A useful instruction states:

* **the file and the model** — which chain, and which model if the file has more than one;
* **the target** — residue number, insertion code if any, and the current residue;
* **the change** — substitution, deletion, truncation, tag, or rebuilt region;
* **the boundaries** — the residue range to keep, so a deletion does not take a neighbor with it;
* **the expected output** — a new PDB or mmCIF file, a specific chain naming, or a comparison against the original.

## Edits that work well

* **Point mutations** — one or several substitutions, applied to a named chain.
* **Truncations and domain removal** — keep a range, drop the rest, and state what happens to the termini.
* **Tags, linkers, and fusions** — add a His-tag or a short linker at a defined terminus.
* **Rebuilding** — model missing residues or loops, and say whether the rebuilt region should be minimized afterwards.
* **Cleanup** — drop waters, ligands, or alternate locations, renumber chains, or split a complex into its chains.
* **Batch edits** — apply the same substitution across many files in a project.
* **Comparisons** — align wild type and mutant and report RMSD, or list which residues actually moved.

Sequence-level editing is the same idea one level up: ask for a codon change, a truncation, or a tagged construct on a sequence you attached, and review the resulting record and translation before you use it.

## What is not available yet

Be explicit with collaborators about the gap, because it changes how a task is scoped:

* **No visual editor.** There is no canvas for selecting atoms, dragging side chains, or adjusting a rotamer by hand.
* **No direct file editing in the browser.** You cannot open a PDB and type over a line in a viewer; the change is a request, not a hand edit.
* **No dedicated structure workspace.** Editing happens inside an ordinary task, alongside the rest of the analysis, rather than in a separate molecular modeling tool.
* **No interactive 3D preview in the conversation.** Results come back as files — and as figures where the workspace can render them — not as a model you can rotate and edit in place.

If a task needs many precise, iterative adjustments, plan for several turns of text instructions, or make the changes in a desktop modeling tool and bring the result back into the task. If you are unsure whether a particular edit is supported, ask BioAgent before uploading; it can tell you which tools are enabled for your workspace.

## Verify before you rely on it

Treat an edited structure as a new model that needs checking:

1. Open the output and confirm the residue numbering, chain labels, and total length match what you intended.
2. Ask BioAgent to list every difference from the input file, and confirm the list contains only the edits you requested.
3. Check whether the change came from an experimental structure, a prediction, or a modeling step, and record the method and parameters with the file.
4. Look at the local environment of the edited site — a substitution that clashes with a neighbor is a modeling problem, not a result.

Keep the input file, the output file, and the instruction that produced it together in the project. Edited structures are working models for research; they are not validated experimentally, and they should not be used for clinical or regulatory decisions without independent confirmation.

For the compute behind structure prediction and design, see [Models & Compute](/docs/features/models-and-compute). To confirm which structure tools a workspace exposes, see [Resources](/docs/features/resources). To have a completed task checked, see [Scientific Review](/docs/features/scientific-review).
