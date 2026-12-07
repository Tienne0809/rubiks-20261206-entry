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
- Phase 1 is searched by FULL endpoint enumeration: at each phase-1
  depth every G1 endpoint is visited (duplicates skipped) and its
  shortest phase-2 finish is taken, so the result is the true optimum
  over two-phase solutions up to that depth — not the first solution
  the depth-first order happens to hit.
- Four configurations per cube: the phase-1 subgroup is pointed at two
  different axes by whole-cube rotation, and each axis is searched on
  both the cube and its inverse. The shortest solution found wins, and
  every later configuration only searches lengths that beat it.
- A second pass then deepens the worst cubes: phase-1 depth 13 is
  enumerated (same full-endpoint method) on the axis-1 forward
  configuration, worst cube first, under a fixed node budget. Depth 13
  is where the extra moves hide — on the practice set it cuts two
  20-move cubes to 18 and 19.
- All budgets count search nodes, never the wall clock, so two
  executions on the same input are byte-identical.

## Measured results (kit scorer, local)

- Practice set: **731,050** (was 716,323 for the two-axis first-solution
  version), passed 1, answered 10/10, two runs byte-identical.
- Two fresh 10-cube sets drawn with the kit's own Cube class (16–18
  move scrambles): 753,986 (unchanged) and 838,021 (was 798,932).
  Mean over 20 fresh cubes: 796,004 vs 776,459 for the previous
  version. The gain is solver strength, not practice fitting.

## Running

The grader runs `node /bot/main.ts`. The program reads every instance
directory under `/input`, solves each `cube.txt`, and writes
`solution.txt` into the matching directory under `/output`. The
`MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` environment variables
override those roots for local runs.

## License

MIT — see `LICENSE`.
