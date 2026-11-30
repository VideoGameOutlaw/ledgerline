# Ledgerline

Ledgerline is a spreadsheet for the browser with an incremental computation engine written from scratch in TypeScript, with no runtime dependencies.

[Open the live demo](https://videogameoutlaw.github.io/ledgerline/)

![A loan amortisation book on ruled ledger paper, with a selected formula, its coloured references and two charts](docs/hero.png)

> Built by Claude Opus 5.5, published as an experiment.

## Features

- **Formula language**: A1 and R1C1, whole rows and columns, other sheets, names, structured tables, array constants, dynamic arrays with spilling and `A1#`, LET, recursive LAMBDA, MAP, REDUCE, SCAN, BYROW, BYCOL, MAKEARRAY, GROUPBY and PIVOTBY.
- **378 function names** (355 distinct functions and their older aliases): mathematics, matrix, statistics, distributions, text, regular expressions, dates, lookup, arrays, finance, information. The Functions panel lists them with their arguments.
- **Incremental engine**: shared formula storage, R-tree of range nodes, evaluation by topological height, early cut-off, volatile and asynchronous functions, optional iteration of circular references.
- **Three evaluators**: a tree-walking interpreter, specialised closures, and WebAssembly kernels for numeric fills made by a small encoder in this repository.
- **Editing**: insert, delete and move rows, columns and ranges with reference rewriting, undo and redo, sorting, filtering, fill series, conditional formats, validation, charts, goal seek, and a simplex and branch-and-bound solver.
- **Files**: XLSX reading and writing with its own ZIP, DEFLATE and XML code, CSV and TSV with delimiter sniffing, and JSON.
- **Page**: a canvas grid over 1,048,576 rows and 16,384 columns, frozen panes, formula colouring, completion and argument help, a dependency explorer, and a recalculation view that plays the dirty wave.

![The dirty wave moving down Pascal's triangle modulo 2: amber cells changed, blue cells were evaluated and stayed the same](docs/recalculation.png)

## How it works

**Storage.** Each column is a sparse list of 512-row chunks. A formula is parsed into a tree whose references are offsets from the host cell, so a column filled with the same formula has one tree, one compiled closure and one dependency list, interned by content.

**Dependencies.** An edge to a single cell is an entry in a hash map. An edge to an area larger than four cells goes through a range node, shared by everyone who reads that exact area and stored in one R-tree per sheet. `SUM` over 100,000 cells is therefore one edge. When a cell changes, a point query finds the range nodes above it.

**Order.** Every formula carries a height greater than that of everything it reads. When formulas change, Kahn's algorithm relabels their forward cone, range nodes included. Cells it cannot reach sit on or behind a cycle; Tarjan's algorithm isolates the cycles. Recalculation takes dirty cells from the lowest height up, and pushes the readers of a cell only when its value changed. That is the early cut-off: the wave stops where a value comes out the same.

**References known late.** `INDIRECT`, `OFFSET` and `A1:INDEX(...)` report the areas they touched. Those become edges after evaluation, and if a height was too low the cone is relabelled and the cell queued again.

**Spills.** A spilled value belongs to its anchor, and the anchor's edges cover the whole rectangle. Overlaps are settled by reading order, so the outcome is independent of the order of edits.

**Caches on range nodes.** A range node can hold a hash index, which makes repeated exact lookups constant time, and a running sum. `SUM(A$1:A8)` starts from the cached `SUM(A$1:A7)`, so a running total costs one addition per row with the same addition order.

**WebAssembly.** When at least 48 cells of one shared formula are dirty at the same height and the formula is arithmetic, comparisons, IF and a few functions, the cells are run in batches of 1,024. Inputs are packed into columns of doubles. Each intermediate is folded into an accumulator as `x*0`, so any overflow or domain error marks the row, and marked rows are evaluated again by closures for the exact error value.

**Structural edits** map every cell and reference through one function, and relink the graph. Inserting or deleting whole rows and columns re-evaluates only formulas whose references changed meaning; moving or shifting part of a sheet queues every formula and relies on early cut-off.

The rules for errors, coercion, dates, rounding and spilling are in [docs/semantics.md](docs/semantics.md).

## Run

Node 22.18 or newer.

```sh
npm ci
npm run dev          # the page
npm test             # unit, reference, fuzz and file tests; needs python3
npm run test:browser # builds, then drives the page in headless Chromium
npm run bench        # the timings below
npm run reference    # recompute tests/reference.json with python3
```

## Tests

- 680 reference cases whose expected values are computed in Python with the standard library only: exact rationals, `statistics`, `datetime`, `decimal`, and numerical integration for distributions. A test fails if any function has no case. Both the compiled path and the interpreter run all of them.
- 18,000 random edits (values, formulas, structural edits, sorts, moves, names, undo and redo) over 300 books. Every sixth step the book is typed into a fresh workbook in shuffled order and every value must match; half of those rebuilds use the interpreter.
- Undo back to the start and redo to the end, over random sequences.
- Printing then parsing 4,000 random formulas in A1 and R1C1.
- WebAssembly, closures and interpreter on 120 random numeric fills with blanks, text and logicals mixed in.
- Counters: one evaluation for an edit under a 100,000-cell SUM, one for an edit inside a 50,000-row fill, one per cell in a lattice.
- DEFLATE in both directions against zlib, XLSX round trips over 60 random books, and Python's `zipfile` and `ElementTree` reading the result.
- The solver against vertex enumeration and exhaustive integer search on 600 random programmes, and the regular expressions against the host engine on 3,000 cases.

## Measured

On an Intel Xeon E5-1680 v2 with other work running, Node 22. One run of `npm run bench`.

| | |
|---|---|
| fill 100,000 formulas | 371 ms |
| recalculate them: interpreter / closures / WebAssembly | 211 / 55 / 47 ms |
| edit one input under two 100,000-cell sums | 7 ms, 3 formulas evaluated |
| edit the head of a 100,000-cell chain | 66 ms |
| insert a row above 300,000 cells | 1.8 s |
| draw a 1440x900 grid full of data, software rendering, 90th percentile | 3.1 ms |

WebAssembly barely beats closures, because packing the inputs costs most of what the kernel saves.

## Limitations

- A circular reference that closes only because of the size of a spill can have more than one consistent answer, and then the one shown may depend on the order of edits. In a longer fuzz run of about 2,900 random books, two ended in such a state.
- Structural edits relink the whole workbook, and undoing one reloads a snapshot; both take seconds near half a million cells.
- Every spilled change also wakes plain readers of the anchor cell, and relabelling after a formula edit walks the whole forward cone, so those edits can evaluate or visit more than strictly needed.
- Formulas are re-printed in canonical form: spaces and redundant parentheses are not kept. Union and intersection operators, 3-D references and legacy array formulas are not supported.
- Charts and filter criteria are saved in JSON but not in XLSX. Merged cells, comments, images, themes and macros in an XLSX are ignored. Files have been checked with Python's readers, not with Excel itself.
- SUBTOTAL treats every hidden row as filtered. English function names and separators only.
- The solver handles linear models; nonlinear ones are detected and refused. Goal seek finds one root.
- Old-style figures come from Georgia or Gelasio. Where neither is installed the grid falls back to another serif and may show lining figures.
- The page is tested in Chromium only.

## License

MIT
