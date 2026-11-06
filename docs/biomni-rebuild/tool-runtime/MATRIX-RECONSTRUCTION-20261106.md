# Reconstructed runtime matrix — 2026-11-06

The claimed `tool-runtime-matrix.json/csv` was not present on remote main, so a
224-row matrix was reconstructed from:

- `docs/biomni-rebuild/tool-runtime/tool-runtime-verify.json`
- `data/biomni-tools/tool-runtime-blockers.json`
- `data/biomni-tools/tool-runtime-remediation.json`

## Summary

```text
tools                         224
importableTools               167
binaryCompleteTools           221
missingUniquePackages          28
missingUniqueBinaries           4
blocked                       216
environmentReadyNotExecuted     8
runnable                        0
validated                       0
```

Every row carries:

```text
module / name
importable / binaryPresent
missingPackages / missingBinaries
blocked / reasons
network / gpu / unknownImports / registered
environmentStatus
installCommands
validation=not_executed
execution=not_executed
runnable=false / validated=false
```

This is a **reconstruction**, not the user's original matrix. It does not contain
the original static import/API-host/tier columns because those inputs were not on main.
No tool is marked runnable or validated.
