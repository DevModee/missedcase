# MissedCase

[![Verify](https://github.com/DevModee/missedcase/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/DevModee/missedcase/actions/workflows/verify.yml?query=branch%3Amain)

**Would your tests catch the bug if someone put it back?**

A coding agent fixes an off-by-one error and writes two passing tests. Both tests also pass on the broken version. MissedCase runs the same assertion against two Git revisions, reintroduces selected mistakes in disposable copies and shows exactly which tests notice.

Local CLI for JavaScript and TypeScript. No account, API key or model required. [1.x compatibility](docs/cli.md#compatibility-in-1x) · [CI runs](https://github.com/DevModee/missedcase/actions/workflows/verify.yml) · [Limits](docs/limitations.md) · [MIT](LICENSE)

## New in 1.3

What happens if a client submits the same order twice? Does a cart total change when you reverse the items? Try the [retry example](docs/stateful.md) and the [cart example](docs/metamorphic.md). Both run on a self-contained module before the first commit.

In an existing repository, [map test quality by file](docs/quality.md), [find assertions on mocked calls](docs/mock-audit.md) or [check refactor sensitivity](docs/refactors.md). The [PR preview](docs/pr-review.md) repeats the run and selects changed lines where the suite missed an observable difference. Posting a comment requires a separate command.

These commands are experimental. The examples include the faulty implementations, fixes and limits of each check.

## Decision tables and thresholds

Write a [decision table](docs/matrix.md) before implementing a rule. For example, check every combination of membership and express shipping just below, at and above the free shipping threshold. The experimental matrix command needs only the table and a trusted, self-contained module. It runs without Git.

```sh
npx missedcase matrix --config matrix.json
```

For existing projects, [compare test effectiveness](docs/regressions.md) across revisions, set [per-file mutation thresholds](docs/configuration.md#per-file-mutation-thresholds) or [reuse eligible results](docs/cli.md#incremental-mutations) from a trusted local run.

## Also available

Version 1.1 adds [automatic test discovery and PR checks](docs/scan.md), [Jest 30](docs/test-runners.md), [verified test generation](docs/generate.md), extended [Project DNA](docs/project-dna.md), interactive HTML, a read-only MCP server and a [VS Code extension](integrations/vscode). Discovery, historical ranking, generation and editor integrations are experimental.

## Try the demo

Use Git and Node.js 24.12 or later. Install [MissedCase from npm](https://www.npmjs.com/package/missedcase) in an empty directory to try the demo.

```sh
npm install --save-dev --ignore-scripts missedcase@1.3.0
node node_modules/missedcase/examples/coupon.mjs
```

To run the same example from source, use the release tag.

```sh
git clone --branch v1.3.0 https://github.com/DevModee/missedcase.git
cd missedcase
npm ci --ignore-scripts
npm run build
npm run demo
```

The [demo](examples/coupon.mjs) creates a temporary repository. A coupon is valid through hour 18. The test suite checks 17 and 19. A generated property finds the missing input and repeats it in fresh processes. The demo then fixes the comparison, adds that exact input as a case and replays the result.

```text
Suite       passed  2/2 passed  ·  3 runs
hours  violation  Postcondition 1 failed. The same check failed again on the saved input.
  Input [18]  ·  seed 42  ·  path 45

C1  verified-fix  Accept through hour 18, inclusive.
  [18]  false -> true  expected true
Mutations   0/1 detected (0%)  ·  1 survived  ·  0 excluded
Added tests detect 1 more  ·  100% on the same variants
```

These are excerpts from the demo. The percentages describe **one synthetic edit**. The original tests still pass when `<=` becomes `<`. The added assertion catches it. The temporary repository and its evidence are removed on exit.

## Use it in a project

From the root of a trusted Git repository, install the CLI and commit the lockfile to preserve the integrity check on subsequent installs. For manual verification, download the [GitHub release](https://github.com/DevModee/missedcase/releases/tag/v1.3.0) and compare the tarball with `SHA256SUMS` before installing the local file.

```sh
npm install --save-dev --ignore-scripts missedcase@1.3.0
npx missedcase init
npx missedcase doctor
```

Review `missedcase.json`, select the tests to treat as the original suite and add a separate [case and control](docs/configuration.md). Check the last commit or supply `--base`. Use `--worktree` to include uncommitted changes.

```sh
node node_modules/missedcase/dist/cli.js check --diff --profile quick
node node_modules/missedcase/dist/cli.js report --format markdown
```

Run the printed `replay` command with the same local binary and the saved run ID. Keep `.missedcase/` private. **Only run trusted code.** Test runners and dependencies can use your account's permissions. Read the [security policy](SECURITY.md).

## What the evidence means

| Question | Where to start |
| --- | --- |
| Did the intended assertion fail before and pass after? | [Direct exports, node:test and Vitest](docs/test-runners.md) |
| Which mistakes escaped the suite? | [Diff-scoped mutations and coverage](docs/mutation-testing.md) |
| Which input breaks the rule? | [Properties, contracts and shrinking](docs/properties.md) |
| Can another developer repeat it? | [Replay](docs/replay.md) and [CI artifacts](docs/ci.md) |
| Can past fixes guide the next check? | [Project DNA and memory](docs/project-dna.md), experimental |
| How can an agent design cases before seeing the patch? | [Agent Skill and passive hook](docs/agent-skills.md) |
| How can I exercise a synthetic browser fixture? | [Optional Playwright checks](docs/visual.md) |

An import failure, a missing test or a failing control cannot confirm a repair. A consistent result over three runs can still be flaky. A run with no executable mutations has no score.

StrykerJS offers broader mutation tooling. TestDelta evaluates tests across revisions. MissedCase connects a specific requirement, control, observed values and a repeatable local check. See the [comparison](docs/comparison.md), [benchmark](docs/benchmarks.md) and [research notes](docs/research.md) for scope and evidence.

[Getting started](docs/getting-started.md) · [CLI](docs/cli.md) · [Architecture](docs/architecture.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

The most useful contribution is a small, public regression with a clear rule and a test that passes on the wrong version. Include a control that works on both revisions.
