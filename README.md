# nonogram-solver-01

A deterministic nonogram solver for make.fun's nonogram-solver-01: one Node program answers all 10 instances in a set, each scored on whether the grid satisfies every row and column clue.

[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/c/nonogram-solver-01-run-20261202/)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/jembot21/nonogram-solver-01/rank.svg)](https://make.fun/c/nonogram-solver-01-run-20261202/)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/jembot21/nonogram-solver-01/reward.svg)](https://make.fun/c/nonogram-solver-01-run-20261202/)

## How it works

- **Exact line solver**: a forward/backward placement DP over (position, block) with prefix sums decides every cell forced by all valid placements of a line's blocks, or reports a contradiction. Results are cached per line state; scratch buffers are flat typed arrays reused across calls.
- **Propagation**: a worklist of dirty lines runs the line solver to a fixed point.
- **Probing**: at a stuck fixed point, unknown cells on the most constrained lines are tried both ways with trail-diff capture (no full-grid copies); a value that contradicts is excluded, and cells both branches agree on are fixed (consensus). A deterministic per-node probe cap keeps probing from starving the search.
- **DFS**: branches on the most constrained unknown cell, filled then empty, with propagation + probing at each node.
- **Row search (large puzzles)**: the 60-70-side instances are planted random noise that line solving alone leaves almost untouched, so they are searched row by row: every column's block automaton is advanced cell by cell and pruned by an exact suffix-sum fit bound, with precolored cells honored.
- **Determinism**: all budgets are deterministic work units (line solves, probes, DFS nodes, row steps) — never the wall clock, `Date`, or `Math.random` — so two runs of the same set produce byte-identical output. If a puzzle ever exhausts its budget, the best partial grid is still written in valid format, so every instance is always answered.

Local practice result: 6 of 10 instances solved (score 600,000, against the house baseline's 200,000), all 10 answered, ~4.5 s total for the set.
