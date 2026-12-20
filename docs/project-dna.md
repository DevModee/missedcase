# Project DNA and regression memory

Project DNA asks which previously confirmed edit to try first. Regression memory asks which configured test to repeat first. Both use local JSON records and Git ancestry. Neither needs a remote service.

## Find and confirm a correction

```sh
missedcase history --head HEAD --limit 100 --json
missedcase history --learn HEAD --case C1
```

Use the second command only when HEAD is the historical fix for `C1`. Otherwise supply its commit ID. The history scan associates source paths with tests and contracts changed in the same non-merge commits. Words such as *fix* and *regression* produce unverified clues. Co-occurrence alone cannot establish causality.

Learning requires a single-parent commit, an existing module and a direct verification case with an explicit expected return value. Set `boundary` to `inclusive` or `exclusive` for a comparison. For example, the [coupon case](configuration.md) can confirm a change from `h < 18` to `h <= 18` in `export const accept = (h: number) => h <= 18`.

Omit `boundary` for other supported repairs. The table shows the fixed expression followed by the historical mistake that must be reproduced.

| Family | Fixed expression | Inverse edit |
| --- | --- | --- |
| Nullish default | `n ?? 10` | `n \|\| 10` |
| Boolean logic | `a && b` | `a \|\| b` or the reverse |
| Numeric arithmetic | `n * 1000` | `n / 1000` or the reverse. Addition and subtraction also swap. |
| Numeric rounding | `Math.round(n)` | `Math.floor(n)`. Floor and ceiling also swap. |

For example, suppose the repair changes `export const apply = (n: number | null) => n || 10` to use `n ?? 10`. Use this entry in `cases` with the commands above.

```json
{
  "id": "C1",
  "module": "a.ts",
  "export": "apply",
  "criterion": "Preserve zero when applying a default.",
  "args": [0],
  "expected": 0,
  "control": { "args": [null], "expected": 10 }
}
```

The control returns 10 on both revisions. The case returns 10 before the correction and 0 afterwards. Replacing the fixed operator must bring back 10 on the case input.

The engine requires one compatible inversion that restores the parent module's token sequence. The control must pass, the case must fail on the parent and pass on the fix, and the inverse must repeatedly recover the earlier failing output. The resulting `.missedcase/dna/DNA-*.json` links the contract, revisions, source fingerprints, attempts, operator and inverse observations.

Binary operands must agree on a recognized primitive type. Comparisons accept number, string or bigint. Logic requires booleans and arithmetic requires numbers. For defaults the left operand is checked after removing null and undefined. The TypeScript checker sees one source file and the bundled ES5 declarations. It does not follow imports, load plugins or read the project's TypeScript configuration. Rounding requires a recognized global Math call with one numeric argument. JavaScript inference is limited to literals. Unresolved types cannot qualify for historical ranking. No unit or currency semantics are inferred from arithmetic. The runtime checks still decide whether the repair qualifies.

## Compare strategies on a later change

```sh
missedcase check --diff --strategy generic --max-mutants 3
missedcase check --diff --strategy history --max-mutants 3
```

Keep the revisions, configuration, dependencies and limits fixed. Save both run IDs. Compare selected variants, added detections, elapsed time and unfinished work. A small cap can produce a partial run.

The historical fix must already be reachable from the target's base. A committed candidate cannot train on itself. Matching requires a compatible case for the current module and callable, the same operator swap, primitive operand type and surrounding expression context. The report's `origin` links the selected variant to its evidence. This strategy reorders existing candidates. Without eligible evidence it preserves generic ordering. Its value on unfamiliar code remains experimental.

The [chronological pilot](../benchmarks/dna/protocol.md) shows how a verified loop bound affected the order of mutations in a later refactor. The original suite detected both matching edits. The extra case found no additional survivor.

## Manage regression cards

A primary `check` stores a card only for a `verified-fix` between committed revisions. Repeated identical evidence is deduplicated. Replay, working snapshots and mutation results cannot create cards.

```sh
missedcase memory
missedcase memory export
```

Use `missedcase memory forget REG-ID` with the complete ID to delete one card. The export contains evidence references and contract details. Treat it as private. Deleting a card leaves runs and DNA records intact. A future check can establish the same evidence again.

When the module changes and a recorded fix is already in the base history, a matching case, contract signature, test digest and specification digest move that case earlier. Stale matches appear as `review-required`. The CLI executes only cases in the active configuration. Review changed dependencies and helpers separately.
