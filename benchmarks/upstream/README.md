# Cross-check with the upstream functional tests

This experiment asks whether the tests committed by the original maintainers distinguish each [pair of revisions](../selection.md). It runs independently of the MissedCase CLI, TestDelta and Stryker. The [observations](results.json) include all attempts. The main tool comparison uses a smaller fixed set of probes.

## Observed outcomes

Each cell gives the number of rows with that outcome. All three repetitions agreed in all 60 combinations. No run timed out or produced an unreadable report.

| Tests used | Code under test | Ten historical pairs | Five metadata controls |
| --- | --- | --- | --- |
| Parent | Parent | 10 passed | 5 passed |
| Parent | Candidate | 9 passed, 1 failed | 5 passed |
| Candidate | Parent | 9 assertion failures, 1 exception | 5 passed |
| Candidate | Candidate | 10 passed | 5 passed |

The [array-index patch](https://github.com/d3/d3-array/commit/f005cf8581fd23b1e98be69a84f6535873df10c4) changed four empty-array expectations from `undefined` to `-1`. These four tests failed when paired with the opposite revision. Only the candidate suite added a fifth failure on the parent for the selected missing-value case, at `test/quantile-test.js:121`.

For `round-large`, the parent threw a `RangeError` at the invocation in `test.js:188`. This remains separate from assertion failures. Even when an assertion failed, the upstream suite could stop earlier than the specific example in the manifest. For `url-port` the observed line was 250, before line 251. For `bytes-subunit` it was 50, before line 51. Use the separate probes to evaluate the exact frozen inputs.

On Windows x64 the 180 launches took 110,801 ms of wall time, excluding installation and cloning. Median elapsed time per launch was 1,326.5 ms. Maximum reported driver RSS was 206,648 KiB, measured within one process. Neither measurement represents the peak of the entire concurrent workload. No models were called.

## Reproduce

Use a disposable environment without credentials, with Git, npm and Node **26.15.1**. Start at the repository root. Obtain the five no-checkout Git clones using the [comparator setup](../comparators/README.md#run-in-a-clean-checkout). Skip cloning if those histories are already in `.scratch/selection`.

```sh
node benchmarks/upstream/run.mjs --prepare
npm ci --prefix .scratch/upstream/tools --ignore-scripts --no-fund --no-audit
```

Review the pinned code and disconnect the runner from the network before execution. Reuse the prepared tools for repeated runs. Archive any previous `.scratch/upstream/upstream-results.json` outside that path first. The harness refuses to overwrite it.

```sh
node benchmarks/upstream/run.mjs --self-test
node benchmarks/upstream/run.mjs --all
```

The self-test checks a pass, an assertion failure and a thrown `RangeError` through each runner. The full run validates the manifest digest, first-parent relationships and declared lockfile blob IDs. Git supplies the original file bytes without a checkout. Test trees include fixtures. Entry files are `test.js`, `test/*.mjs` or files ending in `-test.js`. The Vitest run uses the upstream source alias and include pattern. For compare-versions the tests import the ESM source. No lint, build, type checks or package scripts run.

Each row has four observations. `old` uses the parent tests, `new` uses the candidate tests, `before` runs on parent code and `after` runs on candidate code. Each combination runs three times in fresh directories and processes. Order alternates by repetition. Three rows can run concurrently. Each process has 30 seconds, a V8 seed of 42, UTC, a fresh home, a restricted environment and Node permissions denying network and child processes. AVA and Vitest need worker threads. Vitest also needs native add-ons. Node permissions alone cannot contain hostile code.

The [separate tool lock](package-lock.json) pins a common environment. Mocha 12.0.3 and AVA 8.6.0 are newer than the historical ranges. Vitest uses 5.1.0, and `node:test` comes with the pinned Node runtime. The two d3-array runners use separate d3-random versions. Historical dependency graphs were not restored. Treat these as observations under the stated tools, independent of the original CI environments.

Compare the row IDs, source and test digests, statuses, counts, failure types, test file locations and title hashes. A passed observation requires a valid runner report with the expected exit code. The decoder checks the named upstream bisector skip in d3-array. The skip is excluded from passes. A failed observation can include a thrown exception. Read `failures` before attributing it to a particular assertion. Inconsistent attempts, timeouts and undecodable reports remain separate.
