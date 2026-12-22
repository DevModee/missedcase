# Changelog

## 1.3.1

- Prioritize surviving boundary mutations (`<=`/`<`, `>=`/`>`) before other operators in [PR review previews](docs/pr-review.md) when multiple survivors share a line or more than ten changed lines qualify.
- Label boundary comments with `Boundary check:` and report the count of additional omitted changed lines in the review summary.

## 1.3.0

These additions are experimental. Existing checks and report schemas remain compatible.

- Reproduce failures across sequences of calls with [stateful](docs/stateful.md) and check relationships between outputs with [metamorphic](docs/metamorphic.md).
- Inspect [mocked assertions](docs/mock-audit.md) and [refactor sensitivity](docs/refactors.md).
- Group evidence by file with [quality](docs/quality.md).
- [Preview PR comments](docs/pr-review.md) after repeating a diff check. Sending a review requires a separate explicit command.

## 1.2.0

- Check explicit decision tables in fresh workers before the first commit with the experimental matrix command.
- Compare previously detected mutations against HEAD with the experimental regressions command.
- Reuse stable mutation results from a trusted local report with --incremental.
- Apply per-file score and survivor limits and prioritize protected files within the mutation budget. Use the v1.2 schema files for these extensions.

## 1.1.0

- Discover new assertions with [scan](docs/scan.md) and opt in to discovery in the GitHub Action.
- Support Jest 30 and explicit exception and numeric outcome contracts.
- [Generate](docs/generate.md) a node:test regression from a verified direct case and check it against both revisions before printing it.
- Add optional typed history patterns, expandable HTML reports, read-only MCP summaries and a separate VS Code extension.
- Keep the original v1 schema files pinned. Use the v1.1 schemas for extended inputs and reports.

Discovery, test generation, Project DNA and editor integrations are experimental. Use only trusted code.

## 1.0.0

- Define the [1.x compatibility policy](docs/cli.md#compatibility-in-1x) for core CLI options, exit codes, configuration and JSON reports. The published v1 schemas are unchanged.
- Reject saved verdicts that contradict the observations or budget. Keep the original tool version for replay.
- Keep passive hook failures nonblocking with global options before the command.
- Test installation from the packed archive on Node 24 and 26 across Linux, macOS and Windows. Run the synthetic benchmark on Linux.

Historical ranking, local regression cards, agent hooks and browser checks remain experimental. The public five-repository measurements used prerelease builds.

## 0.2.0-beta.1

- Report missing Git bases and Vitest installations together in `doctor` ([#3](https://github.com/DevModee/missedcase/pull/3)).
- Show the mutation strategy and historical matches in Markdown ([#4](https://github.com/DevModee/missedcase/pull/4)).
- Classify interrupted assertion runs as inconclusive and preserve evidence of conflicting completed observations.
- Recognize typed local loop bounds and selected numeric calls when matching historical patterns.
- Identify the viewport and step of an interrupted browser check. Allow more time for initial navigation within the same overall budget.
- Publish the complete benchmark repeat, a separate chronological pilot and a Windows Stop hook delivery check.

Configuration and report schemas remain at version 1. Replay requires the original runtime and MissedCase version. Keep the alpha archive for saved alpha runs. Historical ranking is experimental.

## 0.1.0-alpha.1

First public preview under the name MissedCase. The original design used the working name Blindcheck.

- Compare JavaScript and TypeScript exports, named Node tests and Vitest assertions across Git revisions.
- Explore properties with fast-check and repeat saved counterexamples.
- Measure which mutations survive the original suite and which additional cases detect them.
- Save local evidence, replay runs and review historical boundary patterns.
- Provide an optional skill, passive completion hook, Chromium checks and a composite GitHub Action.

The report and configuration schemas are version 1. The CLI and formats may change during alpha. See [limitations](docs/limitations.md) before relying on results.
