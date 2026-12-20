# Comparing the same test and the same mutations

This optional benchmark runs the [frozen manifest](../selection.json) through TestDelta and StrykerJS. It uses no MissedCase implementation code. Each historical row has a different purpose from a mutation. TestDelta asks whether the added test fails before the repair. Stryker asks whether adding that test detects more synthetic changes to the repaired module.

## Run in a clean checkout

Use **Node 26.15.1**, npm and Git in a disposable environment without credentials. The benchmark needs the [Node permission model with network restrictions](https://nodejs.org/api/permissions.html) in the test processes. The production CLI has separate runtime requirements. Run the following commands from the repository root.

```sh
node benchmarks/comparators/run.mjs --prepare
npm ci --prefix .scratch/comparators/tools --ignore-scripts --no-fund --no-audit
node benchmarks/comparators/run.mjs --self-test
```

The self-test exercises four local fixtures through the installed tools. It checks an inclusive boundary missed by the baseline, an unchanged control, a thrown exception and a failing smoke assertion. The test checks the inverse mutation by the SHA-256 digest of the entire patched module. No upstream source runs in this step.

The full run needs the public histories in `.scratch/selection`. If the main benchmark already populated these directories, reuse them. Otherwise obtain them explicitly.

```sh
git clone --no-checkout https://github.com/omichelsen/compare-versions.git .scratch/selection/compare-versions
git clone --no-checkout https://github.com/d3/d3-array.git .scratch/selection/d3-array
git clone --no-checkout https://github.com/sindresorhus/normalize-url.git .scratch/selection/normalize-url
git clone --no-checkout https://github.com/sindresorhus/pretty-bytes.git .scratch/selection/pretty-bytes
git clone --no-checkout https://github.com/sindresorhus/round-to.git .scratch/selection/round-to
```

Review the [source snapshots and license notices](../selection.md) before execution. Installation and cloning need network access. Disconnect the disposable runner for the evaluation itself.

```sh
node benchmarks/comparators/run.mjs --all
```

Inspect `.scratch/comparators/results.json`. Archive an existing result before rerunning. The script refuses to replace it. An unavailable tool, missing fixture or unreadable report gives exit code 2 after saving the remaining rows. Exit code 0 means the harness completed. An individual observation may still be inconclusive.

## Inputs and controls

The script verifies the frozen manifest digest, each first-parent relationship and declared lockfile blobs. It records the complete upstream revision, module and official test digests for both sides. A temporary two-commit repository contains only the selected module, package metadata, local JavaScript sources for d3-array, a reporter and generated test files. The local commits have real run timestamps and are discarded after use. Their hashes identify that run only. Use `before.revision` and `after.revision` for durable upstream references.

Each row supplies three selected parent assertions, one smoke input and one regression input. The code translates [these data](../selection.md) into synchronous `node:test` calls using `deepStrictEqual`. The same bytes run on both sides, including metadata controls. These are retrospective probes. The original upstream suites use different runners and are outside this comparison.

Smoke checks and parent probes run separately three times on each revision. The test command uses UTC and a fixed V8 seed. It permits reading only the disposable test tree and denies child processes, network and writes in the tested Node process. The tools themselves need local process and filesystem access. They receive a small environment allowlist and fresh home directories. The harness never executes package scripts, copies repository hooks or sends output to dashboards. Node permissions and worktrees cannot contain malicious code.

## Reading the two comparisons

**TestDelta 0.1.1** receives the newly added `regression.test.mjs` and an explicit fixed command. The npm package's [CLI](https://github.com/mertdotdev/testdelta/blob/77cc524c705e994c7dbed26c1b3b982aa485d769/src/cli.ts) reports `0.1.0` for `--version`. The results retain both version strings and the comparator lockfile digest. Each iteration gets new worktrees. The time limit is eight seconds per command and 30 seconds for each of the three TestDelta invocations.

Use `testdelta.verdict` for the [native exit-code interpretation](https://github.com/mertdotdev/testdelta/blob/77cc524c705e994c7dbed26c1b3b982aa485d769/src/core/verify.ts). The adjacent `evidence` field independently inspects smoke controls, exact test identity, failure location in the equality assertion, both exit codes and stability. A throw inside the target can yield `PROVEN` while the observed assertion stays inconclusive. See `attempts` for named errors, observations, times and process memory.

**StrykerJS 10.2.0** uses the [command runner](https://github.com/stryker-mutator/stryker-js/blob/1e0289ad6735bfdcc353e1ab4e89077b178eec0d/packages/core/src/test-runner/command-test-runner.ts) on the candidate. Both arms receive the same [mutation ranges](https://stryker-mutator.io/docs/stryker-js/configuration/#mutate-string) from a zero-context Git diff. The baseline executes exactly the three selected parent assertions. The augmented arm adds the regression file. Execution order alternates across manifest rows. Each arm has a 120-second cap with one worker and a three-second per-mutant timeout. Coverage, incremental reuse, early bail and dependency symlinks are disabled. A metadata-only row has no changed source range and no mutation score.

Match arms on file, one-based start and exclusive end positions, operator and SHA-256 of the exact replacement. `patchedSha256` reconstructs the suggested edit on the uninstrumented module, allowing a cross-tool join on identical bytes. Similar line numbers alone are insufficient. Each pair retains the raw status, duration and names of failing probes. The command runner can count a thrown exception as a kill.

- `matched` counts the intersection. `unmatched` counts one-sided variants. A missing or invalid report cannot show an improvement.
- `rawBaselineKills` and `rawAugmentedKills` are Stryker's native `Killed` counts over that intersection.
- `comparable` retains pairs with a survivor or a named equality failure in each arm. `confirmedBaselineKills` and `confirmedAugmentedKills` count these assertion failures. `added` requires a baseline survivor killed by the new test. `lost` counts the reverse. Timeouts, unexpected errors and missing kill evidence remain visible.
- Restrict effect estimates to `stryker.eligible` rows. Require both smoke controls, a passing candidate baseline and added probe, and two complete arms. Each arm runs once per row. Repeat the full run to study stability.

## Costs and dependencies

Durations are elapsed milliseconds. Each row separates source extraction, fixture setup and total execution including setup. Direct test processes report peak RSS in KiB. `driverPeakKiB` measures the top-level comparator process at exit through a small preload. It excludes workers and can be null after a timeout. Do not sum peaks or interpret them as concurrent process-tree memory. There are no model calls.

The [lockfile](package-lock.json) pins a separate tool graph. The [manifest](package.json) overrides `minimatch` and `qs` to resolve advisories in Stryker's original dependency ranges ([minimatch](https://github.com/advisories/GHSA-c859-jr93-m5j4), [qs](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw)). Retain these overrides and rerun the self-test for comparability. Neither comparator ships in the MissedCase CLI.
