# BioGenius local source archive · 2026-11-05

This recovery archive holds 297 changed source and documentation paths and 586 file versions across 18 worktrees with archived files.

- [Source snapshot manifest](source-snapshot-manifest.json) identifies each original commit, status, path, content hash and index mode.
- [Original branch archive map](archived-branch-refs.json) lists the initial 129 archive refs and exact tips.
- [Cleanup and recovery map](cleanup-manifest.json) records candidates and original tip commits. A listed deletion may be withheld by a later safety check. The retained main history contains those commits.

Restore in a fresh checkout at the recorded worktree head. Restore working files from `working`; a false `workingFilePresent` records a deletion. Index stages 0–3 are kept separately; stage 1 is the common base, 2 is ours, and 3 is theirs. Apply the original index mode from the manifest when reconstructing an index. Conflict-marked source is a snapshot, not a runnable merge.

Temporary material, binary evidence and files outside the source scope are excluded. The manifest lists scoped exclusions.
