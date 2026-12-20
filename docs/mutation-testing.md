# Measure what the suite catches

Start with a passing baseline and keep the new case outside that suite. In the [coupon example](configuration.md), changing `<=` to `<` leaves hours 17 and 19 unchanged. The extra case at 18 distinguishes the outputs. The report counts this as a survivor of the original suite with `detectedBy` set to `C1`.

```sh
missedcase check --diff --profile standard
missedcase report --format json
```

## Scope and execution

The scanner parses selected source with the TypeScript compiler API. In diff mode it intersects the operator's line with added lines from a zero-context Git diff. Removed lines appear in `mutation.changes` for review. A file with the same token sequence after edits contributes no diff candidates. When code changes on a line, other supported operators on that line can qualify too.

Sources exclude recognized tests, fixtures, generated files, bundles, declarations, vendor directories and configured test files. The scanner skips type-only nodes. It records oversized or unparseable sources as skipped. Inspect `scanned`, `skipped`, `candidates` and `unexecuted` before comparing runs.

Each synthetic variant changes one token in a temporary copy. Supported swaps are strict versus inclusive comparisons, equality versus inequality, logical AND versus OR, addition versus subtraction, multiplication versus division and boolean literals. File digest, offsets, one-based line and column, original token and replacement identify the edit. Generic ordering follows file path and source position. [Project DNA](project-dna.md) can prioritize compatible edits.

The engine repeats the baseline suite on each variant. A consistent assertion failure with unchanged test discovery counts as `detected`. Changed discovery, errors, timeouts and unstable outcomes are reported separately. For a survivor the engine tries matching cases whose candidate assertions passed consistently. An extra failure must repeat before it counts. Generated properties do not participate in this score.

## Read the denominator

- `denominator = detected + survived`. Survivors under review and survivors caught by an extra case remain in this count.
- `score = 100 × detected / denominator`. `--min-score` applies to this original-suite score.
- `augmentedScore = 100 × (detected + additional) / denominator`. Each survivor can contribute at most once.
- Both scores are `null` for a zero denominator. Disabling mutation or omitting the baseline gives `mutation: null`.

## Equivalence and weak assertions

For a survivor without an additional detection, the first matching configured domain can compare raw output across up to 128 distinct input vectors. Each repeat needs two launches and twice the number of inputs in iterations. A stable difference supplies a witness. Equal results over a sample leave the survivor under review.

Only a declared `complete` domain with consistent, equal observations permits `equivalent-in-domain` and exclusion from the denominator. This depends on the author's completeness claim, a pure export and the listed inputs. Other callers, side effects and unlisted arguments remain outside that evidence. Change the scope to `sample` or expand the inputs and rerun to revisit an exclusion.

A `ghost` suggestion requires a direct extra case with an expected value and no ignored fields. The engine examines up to three matching probes or Node test files. A single test must pass and show V8 range coverage at the operator on both versions. Vitest and ambiguous transformed offsets receive no attribution. A suggestion gives the precise missing assertion. Keep the existing test and decide whether the new expectation belongs in the suite.
