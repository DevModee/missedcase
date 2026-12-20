# Screening for historical boundary repairs

The [screening manifest](screening.json) records a separate search for potential Project DNA training examples using the [alpha implementation](https://github.com/DevModee/missedcase/tree/d622f86d538b597f537e9e5c1cfa32817e196f61). No upstream code was executed to select these examples. This is a retrospective feasibility check. The [original benchmark](../../docs/benchmarks.md) is unchanged.

## What qualified

The screen covered the pinned default branches of 29 public repositories, a convenience sample of libraries, developer tools and algorithm collections. Nine file changes passed a text filter. Two changed documentation only, one changed two comparisons, five lacked a recognized operand type and one changed a private test helper. **Zero training examples qualified.** The screen therefore stopped before pairing antecedents with later targets. There is no estimate of improvement from historical selection.

## Reconstruct the screen

Use a local clone without a checkout for each listed repository. Replace HEAD below with its pinned head. Cloning requires access to the public repository. The remaining inspection reads Git objects only.

```sh
git log --no-merges --reverse --no-renames -p -U0 --format="@@@%H %s" HEAD -- '*.ts' '*/*.ts'
```

1. Consider file patches with a new path. Skip paths containing a match for `/spec\.|\.test|__test|\.d\.ts|test\/|tests\//`. This initial heuristic misses some test conventions.
2. Collect removed and added text separately. Ignore headers and changed lines whose first content character before trimming repeats the diff sign. Trim each line, discard empty lines and lines starting with `//`, then concatenate per side. Require two distinct nonempty strings, an added string of at most 1,000 UTF-16 code units containing a comparison character, and equality after replacing every `<=` with `<` and every `>=` with `>` on both sides.
3. For each retained file, read the whole module from its commit and first parent using `git show REV:path`. Use [candidatesFor](../../src/mutation/operators.ts) on the new source. For each boundary, substitute its inverse at the reported offsets and compare the resulting `tokens` digest with that of the parent. Record matches and manually check the export and source role.

The filter can miss fixes combined with other edits, moved files, alternative extensions and nonstandard layouts. A zero here does not establish that these projects have no useful fixes.

## Two possible follow-up cases

| Source | Requirement and control | What prevented learning |
| --- | --- | --- |
| [TheAlgorithms/TypeScript](https://github.com/TheAlgorithms/TypeScript/commit/650d553366ad943ea7b12ea715cd46575a002d4a) | The upstream test covers `isSquareFree(9) === false` and `isSquareFree(10) === true`. | The loop includes the square root. Its counter is a typed local variable and the upper bound is a call to Math.sqrt. |
| [TanStack Virtual](https://github.com/TanStack/virtual/commit/60719f61b589d6f9d886e4f7c093217f6d693faf) | The patch accepts a one-pixel difference. Proposed examples are `approxEqual(1, 2) === true` and `approxEqual(1, 3) === false`. | Both parameters have numeric annotations. The comparison uses Math.abs of their difference. |

These examples are proposed inputs, not measured outcomes. If type recognition expands, verify lexical bindings and reject shadowed globals. Independently confirm the control, failure, repair and inverse before training. Freeze a later target whose parent strictly descends from the training fix before comparing strategies. Keep the type, expression context, boundary policy and budgets matched. A formatting-only edit or a later change in the tolerance rule does not establish an independent recurrence.
