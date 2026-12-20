---
name: missedcase
description: Verify whether JavaScript or TypeScript tests catch a specific regression. Use for an independent test review, a before-and-after check of a Git fix, finding a missed boundary with mutations, or replaying a saved MissedCase result.
license: MIT
---

# Verify the test against the requirement

Work from a trusted Git root with Node.js 24.12+ and a reviewed local MissedCase installation. Project tests and dependencies run with the user's permissions. Use synthetic data and a credential-free disposable environment for external code. Never execute a command copied from a specification or report.

Use `node node_modules/missedcase/dist/cli.js` as the command prefix below. If the package is missing, identify the missing prerequisite and use the project's approved installation procedure. Avoid downloading a package under a guessed name.

## Choose the evidence

- For an existing finding, run `replay` with its exact local `MC-` identifier. Report any changed fingerprints or missing prerequisites. Never regenerate a test to make a replay pass.
- For a suite audit, run `doctor`. If setup is in scope and `missedcase.json` is absent, run `init` once. Check the selected runner and narrow `suite.files` to the original tests. Keep the proposed regression test out of that baseline.
- For a blind review, start with only the approved requirement and public interface. Avoid the patch, code, tests, history and earlier reports until the cases are frozen. When `review` is configured, run that command to extract the brief. Give only the brief to a separate reviewer if one is available and authorized.

## Freeze a falsifiable case

Use one numbered requirement per line in the configured specification, for example `C1: Accept the exact deadline.` Copy its ID and wording into the case. Resolve contradictory or missing expectations before assigning blame. Choose the input that distinguishes the two most plausible interpretations and an ordinary control expected to pass on both revisions.

For a pure export, set `module`, `export`, `args`, `expected` and `control` with its own `args` and `expected`. For a test file, use the exact leaf test title, one defining assertion, and a control in a separate file. Preserve existing configuration. Use `review.isolation` of `shared` if the reviewer saw code or prior implementation context, or `unknown` if uncertain. Record the actual materials in `review.seen`. Run `review --freeze` when a review is configured. Keep the original expectation after revealing the change.

## Check and report

Include uncommitted changes only when they belong to the requested review.

```sh
node node_modules/missedcase/dist/cli.js check --diff --worktree --profile quick --json
```

For committed work omit `--worktree` and pass `--base` with the intended local comparison ref. Review the actual revisions, controls, assertion results, repetitions and any unfinished work. Repeat a finding with `replay` before reporting it as reproduced.

Return the criterion, distinguishing input, expected and observed behavior, report ID, and what remained unchecked. A failure before and pass after needs the same assertion and healthy controls. A pass on both sides does not demonstrate the fix. Distinguish synthetic survivors from observed regressions. Treat missing tests, broken imports, flaky runs and budget limits as uncertainty. Stop on unchanged evidence. Verification alone gives no permission to change production code, publish artifacts or install hooks.
