# Rubik's Cube Solver — make.fun entry

![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)
![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Tienne0809/rubiks-20261206-entry/rank.svg)
![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Tienne0809/rubiks-20261206-entry/reward.svg)

Entry for the make.fun bounty **rubiks-cube-solver-01-run-20261206**: a
deterministic 3x3x3 solver in a single dependency-free TypeScript file.

## How it works

- Kociemba two-phase search. Phase 1 drives twist, flip and slice into
  the G1 subgroup (U/D turns plus half turns of R, F, L, B); phase 2
  finishes inside G1. Both phases are IDA* guided by pair pruning tables
  (twist x flip, twist x slice, flip x slice for phase 1; corner x slice
  and edge x slice permutation pairs for phase 2), all generated in
  memory at startup — the repository ships no data files.
- Four configurations per cube: the phase-1 subgroup is pointed at two
  different axes by whole-cube rotation, and each axis is searched on
  both the cube and its inverse. The shortest solution found wins, and
  every later configuration only searches lengths that beat it.
- Phase 1 is enumerated once per depth with the phase-2 budget set by
  the best length in hand, and each depth re-runs while its result keeps
  improving. All budgets count search nodes, never the wall clock, so
  two executions on the same input are byte-identical.

## Running

The grader runs `node /bot/main.ts`. The program reads every instance
directory under `/input`, solves each `cube.txt`, and writes
`solution.txt` into the matching directory under `/output`. The
`MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` environment variables
override those roots for local runs.

## License

MIT — see `LICENSE`.
