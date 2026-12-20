# Can one extra assertion distinguish a real repair?

## Experimental input families in 1.1

We chose three **known** bugs after seeing their repairs. The [fixture loader](../benchmarks/independent.mjs) uses Git to obtain the pinned code. The checks derive expected values from explicit rules, without comparing implementations to choose an answer. Run each batch three times in fresh workers. Calls in a single batch share module state. No model is involved.

| Requirement | Inputs | Failing before | Failing after |
| --- | ---: | ---: | ---: |
| Median index refers to the original array after inserting a missing value | 18 | 11 | 0 |
| Strip a configured directory index across schemes, path prefixes and trailing slash variants | 16 | 8 | 0 |
| Preserve the whole part when rounding large positive numbers down | 24 | 6 | 0 |

For example, in `[null, 8, 3, 5]` the median of the numeric values is 5. Its zero-based index is 3. The old implementation returned 2. The three selected baseline examples for each library passed on both versions. These are 25 failing inputs across three historical bugs, with nine passing controls. The controls are selected examples from the projects, not the full upstream suites. These hand-authored families do not estimate detection rates on unseen bugs. [Recorded observations](../benchmarks/results/independent-1.1.json) include revisions and the first mismatch per family.

After preparing the pinned checkouts as described below, use Node 26.15.1 and run:

```sh
node benchmarks/independent.mjs
node benchmarks/round-outcome.mjs .scratch/selection/round-to
```

The second experiment changes the contract for round-large to observe RangeError explicitly. Three calls threw before the fix and three returned afterward. This only checks whether the call returned. It leaves the frozen equality study below unchanged.

## Original comparison

The first measurement below remains unchanged. See also the [timeout follow-up](#timeout-follow-up) and [chronological type-aware pilot](../benchmarks/dna/protocol.md).

This retrospective study uses ten historical fixes and five metadata-only controls across compare-versions, d3-array, normalize-url, pretty-bytes and round-to. All 15 rows come from a [manifest](../benchmarks/selection.json) frozen in [dbf39b0](https://github.com/DevModee/missedcase/commit/dbf39b0af34e334e6e814a66829f4f304750462f) before execution. The [selection notes](../benchmarks/selection.md) identify each patch, parent, requirement, test, dependency constraints, rejected candidates and license.

**MissedCase verified 9/10 historical fixes.** The selected parent examples passed on both revisions in all 15 rows. The additional assertion failed before the repair and passed after it in nine cases. One parent threw before the comparison. Independent execution of the candidate suites against parent code also produced nine assertion failures and one exception, although some suites stopped at an earlier example.

On metadata-only changes, generic selection produced **0 false alarms in 4 valid controls** and one unstable control. History selection produced **0 in 3 valid controls** and two unstable controls. These small denominators and timeouts limit what can be inferred about false positives.

## How to read the results

Each row has three examples from the parent tests, a separate smoke control and one assertion adapted from the repair. MissedCase calls the export directly. The [independent comparator](../benchmarks/comparators/README.md) generates named `node:test` tests from the same data. Both protocols use the pinned modules. The 45 baseline entries include 30 for the fixes and 15 for the controls. See the [separate upstream study](../benchmarks/upstream/README.md) for the original functional test files.

The selector saw the patches. These data measure verification of known assertions. They cannot establish how often a reviewer or coding agent would discover a bug, how often real projects have weak tests or how effective the whole upstream suite is. Three projects share a maintainer. The sample favors compact JavaScript utilities with JSON-compatible behavior.

The table reports the original detections over each tool's executable pairs. Each extra count is a baseline survivor caught by adding the frozen case. Different mutation operators and limits produce different denominators.

| Fix | MissedCase verdict | MissedCase baseline | Extra | Stryker baseline | Extra |
| --- | --- | ---: | ---: | ---: | ---: |
| versions-wildcard | Verified | 3/6 | 3 | 5/18 | 9 |
| versions-validator | Verified | 3/3 | 0 | 8/12 | 3 |
| array-index | Verified | 2/6 | 1 | 14/23 | 1 |
| array-step | Verified | 2/12 | 0 | 9/31 | 3 |
| url-directory | Verified | 2/4 | 0 | 6/14 | 0 |
| url-port | Verified | 0/3 | 1 | 0/16 | 9 |
| bytes-subunit | Verified | 3/6 | 0 | 7/16 | 3 |
| bytes-carry | Verified | 2/7 | 1 | 6/18 | 6 |
| round-floor | Verified | 2/9 | 1 | 3/16 | 2 |
| round-large | Inconclusive | 0/1 | 0 | 0/2 | 0 |
| **Total** | **9 verified** | **19/57** | **7** | **58/166** | **36** |

### The exception that separates the verdicts

TestDelta 0.1.1 returned `PROVEN` on 10/10 fixes and `WEAK` on all five controls. Its own CLI reports version 0.1.0. An independent reporter confirmed the expected equality failure in nine fixes. In [round-large](https://github.com/sindresorhus/round-to/commit/8b119524fb2dd70fd547a6be3bab4a58b731b467), the parent threw a `RangeError` before the equality assertion ran. The repaired module returned the expected value. This matters to callers, but the frozen assertion only checks returned values. MissedCase recorded three errors before and three passes after. A named test with an explicit no-throw assertion could verify that part of the requirement.

### Synthetic mutations

In the generic arm, MissedCase selected 66 candidates on changed lines. The 12-variant limit left eight candidates in `array-step` unexecuted. One `bytes-subunit` variant produced a result the JSON adapter could not represent. Of 57 executable variants, the original probes detected 19. The extra assertion detected another seven, leaving 31 survivors. None was excluded as equivalent. The unchanged control modules had no candidates. An incomplete mutation analysis can coexist with a verified historical assertion.

StrykerJS 10.2.0 paired 169 variants across its two arms, with none left unmatched. It reported 58 kills with the baseline and 95 with the added test. Two pairs timed out and one augmented kill lacked usable assertion evidence. On the 166 comparable pairs, named assertions detected 58 before and 94 after, a gain of 36 with no losses. Stryker ran one worker per arm, once per arm. The order alternated across rows.

The tools proposed 55 edits with matching case IDs and SHA-256 digests of the reconstructed patched module. They agreed on 53 classifications. Both tools recorded 16 detections at baseline, the new test caught six more, and 31 survived. Two disagreements matter.

- In `versions-validator` (digest starting `7a563a74`), MissedCase observed a baseline failure while Stryker required the extra test. Replacing the first `&&` in a chain with `||` changes precedence in literal source. An instrumented operator can preserve the original grouping. Matching replacement bytes alone cannot establish identical execution semantics.
- In `bytes-subunit` (`9641c16d`), Stryker recorded a baseline assertion failure while MissedCase rejected the export result at its JSON boundary. That variant stays inconclusive for MissedCase.

### Project DNA

Neither strategy used a learned mutation. The time split permits only earlier selected repairs that are strict ancestors of the target parent. No frozen row declares an inclusive or exclusive boundary and the learner requires a confirmed inverse of a typed comparison. The history strategy therefore falls back to generic ordering. This leaves **zero eligible comparisons** for measuring a benefit from history. A synthetic self-test exercises learning and reuse. A future external evaluation needs a separately frozen set with prior typed repairs and later compatible changes.

### Cost and repetition

**24/30 replays matched** the saved observations, including 13/15 generic and 11/15 history runs. All 20 historical verdicts repeated. Each of the six differing runs had a three-second process timeout on at least one side of the replay comparison. The `flaky` label on a control here reflects mixed completion and timeout statuses. It cannot establish that the function returned inconsistent values.

| Row | Strategy | Difference between check and replay |
| --- | --- | --- |
| bytes-subunit | History | One variant timed out on replay. |
| round-floor | Generic | An extra assertion timed out during the first mutation run and completed on replay. |
| round-floor | History | Two variants timed out on replay. |
| array-docs | Generic | The candidate smoke control timed out initially. The replay passed both revisions. |
| url-version | History | A parent assertion timed out initially. The candidate control timed out on replay. |
| bytes-version | History | The candidate control timed out initially. A parent assertion timed out on replay. |

Each strategy returned exit code 2 in five of 15 initial checks. The three-second limit affected completion under load. Keep these outcomes in the study. A new experiment could lower concurrency or increase the process timeout and report both protocols.

| Measurement | Rows | Median time per row | Largest driver RSS |
| --- | ---: | ---: | ---: |
| MissedCase generic check | 15 | 14,600 ms | 129,148 KiB |
| MissedCase history check | 15 | 14,988 ms | 129,800 KiB |
| TestDelta, three invocations | 15 | 3,834 ms | 54,556 KiB |
| Stryker, both arms | 10 | 11,098.5 ms | 162,988 KiB |

The complete MissedCase 0.1.0-alpha.1 batch took 367,460 ms with Git 2.55.0.windows.3, including setup, parent runs and replay. The largest export worker RSS observed in the initial checks was 61,468 KiB for generic and 61,440 KiB for history.

The verification runs used Node 26.15.1 on Windows x64, UTC and seed 42. The MissedCase batch scheduled up to four independent rows concurrently. Strategy order alternated by row index and each replay ran in another fresh local clone. The comparator protocol ran rows sequentially. Median elapsed times exclude installing tools and obtaining repositories. Peak RSS values are maxima for individual processes in KiB. They exclude other processes running concurrently. Differences in scope, concurrency and process counts preclude a speed ranking. The deterministic runs used zero model calls. Costs for generating tests with a model were outside this study.

## Reproduce the measurements

Read the [MissedCase observations](../benchmarks/results/missedcase.json) and [comparator observations](../benchmarks/results/comparators.json) directly or recompute their totals. In a disposable checkout with Node 26.15.1, Git and npm, run the following from the root.

```sh
npm ci --ignore-scripts --no-fund --no-audit
npm run build
node benchmarks/summarize.mjs
```

For a new measurement, follow the [comparator setup](../benchmarks/comparators/README.md) to prepare its locked tools and clone the five public histories without checking them out. Inspect the selected code first. Use a disposable machine without credentials and disconnect external network access after setup. Node permissions and temporary directories cannot contain hostile code.

```sh
node benchmarks/run.mjs --check-inputs
node benchmarks/run.mjs --self-test
node benchmarks/run.mjs --all
node benchmarks/comparators/run.mjs --all
node benchmarks/summarize.mjs --local
```

The [driver](../benchmarks/driver.mjs) checks parent relationships and lockfile blobs. It uses the built CLI with `check --diff`, explicitly pinned revisions and no installed project dependencies. The limits per strategy are 120 seconds, 3 seconds per launched process, 160 launches, 12 mutations and three repeats. Input generation is off. Each extra detection requires a passing original suite on the variant and a repeatable failure of the added assertion.

Local raw evidence lives in `.scratch/bench/evidence/<case>/`. Review `row.json`, both configurations, the parent report and the two check/replay pairs. The [summarizer](../benchmarks/summarize.mjs) checks their digests and reconstructs edits from Git blobs. The public snapshots retain run IDs, observations, resource costs and variant digests. A run ID alone cannot replay an upstream case without the local files. Archive existing scratch results before a new run. The scripts refuse to overwrite a batch.

## Timeout follow-up

We repeated **all 15 rows** on Windows x64 with Node 26.15.1, including the six mismatches. We used two concurrent rows and the standard 20-second per-process limit. We also changed verification to classify interrupted repeats as inconclusive before testing for inconsistent outputs. These changes and machine load cannot be separated in this run. The follow-up used an isolated development build based on the alpha, before the wider type analysis. The [recorded inputs and results](../benchmarks/results/repeat.json) identify the compiled files by digest.

Both strategies matched 15/15 replays, verified the same nine repairs and passed all five controls with zero false alarms. The initial study matched 24/30 replays. Repeatability includes agreement on an inconclusive outcome. In each arm the exception, the unrepresentable export and the eight unexecuted mutations still left three rows incomplete. The baseline detected 19 of 57 executable variants and the extra assertions caught seven more. Total wall time was 217,006 ms. No historical pattern qualified in this sample.

After the setup above, use a fresh `.scratch/bench-repeat/` location. These commands leave the initial measurements intact.

```sh
node benchmarks/run.mjs --repeat
node benchmarks/summarize.mjs --repeat-local
node benchmarks/summarize.mjs --repeat-totals
```

The second command validates local reports against Git objects. The third reads the published follow-up without rerunning upstream code.

## A separate chronological pilot

The [frozen inputs, procedure and results](../benchmarks/dna/protocol.md) cover one additional repository with a confirmed boundary repair. Historical ordering put two detectable edits earlier in the queue. At six mutations the two strategies selected the same set. The target is a refactor and the edits are synthetic. We keep these results separate from the ten historical repairs above.
