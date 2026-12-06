[![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Tienne0809/rubiks-20261206-entry/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Tienne0809/rubiks-20261206-entry/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver — two-phase, short solutions

A from-scratch implementation of Herbert Kociemba's two-phase algorithm in
plain JavaScript (Node 22, no dependencies), written for the make.fun
competition `rubiks-cube-solver-01-run-20261206`.

## How it works

- **Phase 1** drives the cube into the subgroup G1 (corners and edges
  oriented, middle-slice edges in the slice) with an IDA* search over the
  18 face turns.
- **Phase 2** finishes the cube inside G1 using only U/D quarter turns and
  R/L/F/B half turns.
- The search tries total lengths 14, 15, 16, … upward (node-count budgets
  per length) and returns the first solution it finds, so shorter solutions
  win whenever the budget for that length suffices.

## What makes it fast

All pruning tables are generated at runtime (nothing large is shipped):

- Phase-1 coordinates: corner twist (2187), edge flip (2048), slice (495).
- Phase-2 coordinates: corner permutation (40320), U/D-edge permutation
  (40320), slice permutation (24).
- **Combined pair tables**: (twist, flip), (twist, slice), (flip, slice)
  for phase 1 and (corner-perm, slice-perm), (edge-perm, slice-perm) for
  phase 2. A pair distance dominates the single-coordinate distances and
  prunes the phase-1 tree ~600x harder than the singles alone (measured:
  first G1 prefix at depth 9 in 1,074 nodes vs 679,050).
- Phase 2 also uses iterative deepening on its own depth, so the first
  phase-2 tail found for a G1 state is its shortest, not a wandering
  near-budget one.

## Determinism

The search is bounded by **node counts only**. The program never reads the
wall clock, never uses randomness, and never reads the environment for
variation, so two runs on one set write identical bytes (verified: two
runs on a 10-cube set are byte-identical).

## Measured results (kit scorer, local)

| set | this solver | house baseline (two-phase 1.0.0) |
|-----|------------|----------------------------------|
| practice (kit) | **663,744** (18–21 moves, mean 19.8) | 585,405 |
| random set 1 | **715,617** (mean 18.9) | 581,033 (mean 21.8) |
| random set 2 | **658,044** (mean 19.4) | 570,273 (mean 21.5) |
| random set 3 | **680,641** (mean 19.6) | 594,018 (mean 21.6) |
| random set 4 | **687,042** (mean 19.1) | 584,179 (mean 21.4) |
| random set 5 | **701,235** (mean 19.1) | 584,828 (mean 21.7) |

Mean over the five random sets: **688,516 vs 582,866 baseline (+105,650)**.
Every cube solved; runtime 12–18 s per 10-cube set on this machine (limit
60 s). Table build takes ~2–3 s of that.

## Run it

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`), writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`), one run for the
whole set.

## License

MIT — see LICENSE.
