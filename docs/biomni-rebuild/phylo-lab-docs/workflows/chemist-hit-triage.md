# Chemist: profile and rank a compound series

> Turn a SMILES list into a ranked physicochemical property table with 2D/3D structure views, verifiable RDKit code, and a shareable summary

## 1. Paste the compound series and specify ranking criteria

Start a new task and state the exact descriptors, sort order, and export formats (CSV and SDF):

```text
Calculate MW, cLogP, H-bond donors, H-bond acceptors, and TPSA for these compounds,
check Lipinski's rule of five, rank by Lipinski violations then TPSA, and save CSV + SDF.

gefitinib  COc1cc2ncnc(Nc3ccc(F)c(Cl)c3)c2cc1OCCCN1CCOCC1
erlotinib  COCCOc1cc2ncnc(Nc3cccc(c3)C#C)c2cc1OCCOC
lapatinib  CS(=O)(=O)CCNCc1ccc(o1)-c1ccc2ncnc(Nc3ccc(OCc4cccc(F)c4)c(Cl)c3)c2c1
imatinib   Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1
```

## 2. Review the plan and inspect structures

Approve the execution plan, then open the output `.sdf` or `.csv` in 2D table/grid view. Use Ketcher to adjust a substituent or append an analog, and inspect 3D docking poses (e.g., GNINA / GROMACS outputs) beside the chat.

## 3. Audit code and export

Verify the RDKit calculation code, optionally run a **Scientific review**, and export the ranked summary for your project team.
