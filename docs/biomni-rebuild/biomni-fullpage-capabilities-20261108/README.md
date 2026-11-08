# Biomni scrape push 2026-11-08

Documentation snapshot only. No application code changes. Do not merge to main.

## Contents (assembled from part zips)
Place under: `docs/biomni-rebuild/biomni-fullpage-capabilities-20261108/`

Unzip all `biomni-20261108-partNN.zip` into that folder (parts already contain relative paths like `capabilities-tour-20261108/...`, `app-audit-20261107/...`, etc.).

### Included tours
1. **capabilities-tour-20261108** — Browse all capabilities modal: categories + 80 Start cards, 147 fullpage shots in `shots/`, pages txt, summary/cards_detected/categories_detected.
2. **app-audit-20261107/shots_fullpage** — stitched fullpage repair (108/109; 1 skill page timed out on screenshot).
3. **site-click-tour-20261108/shots_fullpage** — 21/21
4. **site-fill-gaps-20261108/shots_fullpage** — 11/11
5. **drive-eye-tour-20261108/shots_fullpage** — 2/2
6. Root `PUSH_README.md` + `repair-fullpage-summary.json`

### Stats
- repair total_urls 143, ok 142, fail 1
- fail URL: https://biomni.phylo.bio/skills/skill_c30c5d550c6b897400e363e8d1664a3c?section=marketplace
- capabilities: UI "84" includes 4 SOON; 80 clickable cards captured

### Constraints
- Docs-only commit under `docs/biomni-rebuild/`
- Open PR against main; leave PR open (do NOT merge)
- No app code / DNS / deploy / secrets
