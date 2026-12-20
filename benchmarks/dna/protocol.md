# A chronological Project DNA pilot

The [pair](pair.json) is a purposive development example selected after reading both patches, before measuring either strategy. The original screen found no usable training examples with the alpha's type recognition. This follow-up tests a proposed extension for typed local variables and numeric expressions. It does not estimate population effects.

- Learn exclusively from the [square-free fix](https://github.com/TheAlgorithms/TypeScript/commit/650d553366ad943ea7b12ea715cd46575a002d4a). Require a failing assertion on the parent, a pass on the repair and the original failure on the inverse. Reject a non-ancestor or a control failure.
- Evaluate the subsequent [knapsack refactor](https://github.com/TheAlgorithms/TypeScript/commit/b4062be2abcea61f989cabbb971ea82ad5edff5e). This is a later compatible change, not a claim of a second real defect. Run all four example vectors from the [parent test](https://github.com/TheAlgorithms/TypeScript/blob/c2d7aa6895b6655d5c0a5aead130803645a1d2eb/dynamic_programming/test/knapsack.test.ts) and a separate exact-capacity assertion.
- Compare generic and history ordering on the same diff with budgets of 1, 3 and 6 variants. Start generic first and alternate each pair. Run each arm once, with three repetitions configured and one fresh replay. Use Node 26.15.1, seed 42, no dependencies from upstream and no model calls.
- Count historical matches, baseline detections, additional detections, survivors, incomplete results and elapsed time separately per arm. Disclose every budget even if the result is neutral or negative. Under a fixed cap, ranks may change the difficulty of the selected variants. Do not aggregate overlapping budgets.

Sources are [MIT licensed](https://github.com/TheAlgorithms/TypeScript/blob/b4062be2abcea61f989cabbb971ea82ad5edff5e/LICENSE). The upstream implementation stays in a local clone. The vectors above are numeric inputs and outputs.

## Reproduce the pilot

Use Node 26.15.1 at the MissedCase beta tag. Review the pinned exports and their parents before executing them. Run the following from the project root in a disposable environment without credentials. Omit the clone step if the complete local repository already exists.

```sh
npm ci --ignore-scripts
npm run build
git clone --no-checkout https://github.com/TheAlgorithms/TypeScript.git .scratch/dna-research/TypeScript
node benchmarks/dna/run.mjs
```

The runner verifies the [frozen pair](https://github.com/DevModee/missedcase/commit/be4453d), the parent links and the ancestry of the training repair. It uses an isolated local clone and writes a new `.scratch/dna-results.json` without overwriting previous output. Compare the selections, observations and replay flags against [the published record](results.json). IDs depend on the environment. Peak controller memory is a process high-water mark shared across arms. Times cover each initial check, excluding training and replay.

## Observations on Windows x64

The [execution loop](../../src/mutation/run.ts) stops a variant early if an error, timeout or change in test discovery prevents comparison. For example, the first generic arm used 15 processes for the case, controls and baseline, then one for its inconclusive variant. A replay checks the recorded selection against the source and repeats its observations. To repeat training and ranking as well, run the entire pilot in a fresh directory.

The parent returned `true` for 9 three times. The repair returned `false` three times. Restoring the strict bound returned `true` three times again. The target assertion passed on both revisions. Each original probe suite passed before mutation.

| Cap | Order | Historical matches used | Baseline detections | Inconclusive | Unexecuted | Check time (ms) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | Generic | 0 | 0 | 1 | 11 | 4193 |
| 1 | History | 1 | 1 | 0 | 11 | 4780 |
| 3 | Generic | 0 | 1 | 2 | 9 | 4824 |
| 3 | History | 2 | 2 | 1 | 9 | 5978 |
| 6 | Generic | 0 | 3 | 3 | 6 | 6330 |
| 6 | History | 2 | 3 | 3 | 6 | 7225 |

All six replays matched. Each check returned exit code 2 because its cap left some of the 12 candidates unexecuted. Each arm had zero survivors, extra detections and timeouts. At cap 1 the generic arm had no scorable mutation. Historical ordering reached both loop comparisons earlier and took longer at every cap. At cap 6 the selected sets were identical. This example shows an ordering effect on synthetic edits. It provides no evidence of a new defect in the refactor or an improvement in the added assertion.
