# Changelog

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
