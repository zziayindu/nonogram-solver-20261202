[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/zziayindu/nonogram-solver-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/zziayindu/nonogram-solver-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

A fast, dependency-free nonogram (paint-by-numbers) solver written in
TypeScript for Node 22, built for the
[make.fun bounty "Build the best nonogram solver, 2 December 2026"](https://make.fun/bounty/nonogram-solver-01-run-20261202)
($150 prize pool, 50 paid places).

`main.ts` reads the 10 puzzles of a set from `/input/<id>/puzzle.txt` and
writes each answer to `/output/<id>/solution.txt` (`#` filled, `.` empty,
one line per row), all in one run.

## How it works

1. **Exact line solving.** Each row and column is solved by a
   placement-count dynamic program: the number of ways to place its blocks
   (capped at 2) is computed forward and backward, and any cell forced the
   same way in every consistent placement is fixed. Lines are re-solved
   through work queues until the whole grid reaches a fixed point.
2. **Strong probing.** Every still-unknown cell is tried both ways, with
   propagation. A value that contradicts is ruled out — the whole other
   trial's grid is adopted — and cells both trials agree on are fixed.
   Probing repeats until a full pass moves nothing.
3. **Backtracking search.** At each node the grid is probed to a fixed
   point, then the solver branches on the first unknown cell of the most
   constrained line (filled first) and backtracks on contradiction.
4. **Deterministic budgets.** The search budget is counted in line solves
   and search nodes, scaled to each puzzle's size — never in wall-clock
   time — so two executions write byte-identical outputs. If a puzzle is
   still unsolved when its budget runs out, a valid-format grid is written
   anyway, so the instance still counts as answered.

## Practice-set result

`grade-local` on the kit's practice set: **600,000** — the six smaller
puzzles (up to 49×40) solved, the four 60–70 puzzles answered in format but
unsolved — against the house baseline line-guess 1.0.0's 200,000. Both
executions run in ~12 s of the 60 s wall budget, and the L1 regrade
reproduces the outputs byte for byte.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

No installs, no network, no dependencies — only Node's built-in modules.
