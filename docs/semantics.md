# Semantics

The rules the engine follows. Where they differ from Excel, this page says so.

## Values

A cell holds a number (IEEE double, always finite), text, a logical, an error, or nothing. Formulas also pass around arrays, references and lambdas. A formula whose result is a blank shows 0. Negative zero is never stored.

## Errors

| value | meaning |
|---|---|
| `#NULL!` | accepted as input, never produced |
| `#DIV/0!` | division by zero, or a statistic without enough data |
| `#VALUE!` | wrong type, wrong number of arguments, or shapes that do not match |
| `#REF!` | a reference that was deleted or lies outside the grid |
| `#NAME?` | unknown function, name or table |
| `#NUM!` | overflow, a domain error, no convergence, or recursion deeper than 400 |
| `#N/A` | nothing found; also pads arrays of unequal size |
| `#SPILL!` | an array result has no room |
| `#CALC!` | an empty array, or a lambda left as a cell's value |
| `#CIRC!` | the cell is on a circular reference and iteration is off (Excel shows 0 and a warning) |
| `#BUSY!` | an asynchronous function has not answered yet |

Errors are values: they travel through operators and most functions. In a binary operation the left error wins. `IFERROR`, `IFNA`, the `IS` functions, `ERROR.TYPE`, `COUNT`, `COUNTA` and `AGGREGATE` can see them.

Circularity is judged by references, not by the branch taken: `=IF(FALSE,A1,0)` in A1 is circular.

## Coercion

| from | number | text | logical |
|---|---|---|---|
| blank | 0 | empty | FALSE |
| logical | 1 or 0 | `TRUE`, `FALSE` | itself |
| text | numbers, percentages, `$`, thousands, dates and times; else `#VALUE!` | itself | `TRUE` or `FALSE`; else `#VALUE!` |
| number | itself | up to 15 significant digits; exponent form below 1E-10 or from 1E+21 | nonzero is TRUE |

Aggregates such as SUM skip text, logicals and blanks inside ranges and arrays, and coerce values typed directly as arguments. The A variants (AVERAGEA, MAXA, ...) count text as 0 and logicals as 0 or 1.

Comparison order: numbers, then text, then logicals. Text compares without case, by code unit after lowering; there is no locale collation. A blank adapts to the other side. Comparisons use the exact doubles; Excel's 15-digit comparison and its snapping of near-zero sums are not imitated, so `=0.1+0.2=0.3` is FALSE.

Unary minus binds tighter than `^`, so `-2^2` is 4. `^` associates to the left.

## Rounding and display

Display formats, ROUND, ROUNDUP, ROUNDDOWN, TRUNC, FIXED and DOLLAR read a double as its 15 significant decimal digits and round half away from zero on that digit string. `ROUND(1.005,2)` is 1.01 although the nearest double is slightly below 1.005.

## Dates

Serial numbers in the 1900 system. Serial 60 is the 29th of February 1900, a day that never existed; it is kept because files depend on it. Weekdays before 1 March 1900 are off by one for the same reason. Serial 0 reads as 1900-01-00. Typed dates are read as `yyyy-mm-dd`, `m/d/yyyy`, `d-mmm-yy` and `mmm d, yyyy`; two-digit years below 30 are 20xx.

## Arrays and spilling

Any array result spills. An anchor whose area holds typed content shows `#SPILL!` and recovers when the content goes. When two spills overlap, the anchor that comes first in reading order wins whatever the order of entry, so the result does not depend on history. Binary operations broadcast single rows and columns; other mismatches give `#N/A`. `A1#` is the spilled area of A1 and is `#REF!` when A1 does not spill.

If a spill lands on cells that its own formula reads, the formula and everything on that loop become `#CIRC!`. When the loop would vanish if one of its members failed, both outcomes are consistent and the engine does not promise which one is shown.

Whole-column references are clipped to the used rows when a function turns them into an array.

## Regular expressions

`REGEXTEST`, `REGEXEXTRACT` and `REGEXREPLACE` use a built-in engine: literals, `.`, classes, `\d \w \s` and their negations, `\b \B ^ $`, groups, alternation, and greedy or lazy `* + ? {m,n}`. Matching is leftmost-first as in Perl. Time is proportional to pattern size times text length. Back-references and look-around are rejected with `#VALUE!`.

## Number-format codes

Up to four sections; `0 # ? . , %`, scaling commas, `E+00`, fractions, quoted and escaped literals, `_` padding, `*` (ignored), colours, conditions in brackets, `General`, `@`, dates, times, `AM/PM`, fractional seconds and elapsed `[h] [m] [s]`.
