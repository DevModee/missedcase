# Verify your first regression

Start in a trusted Git repository with Node 24.12+ and the [installed archive](../README.md#use-it-in-a-project). Run `node node_modules/missedcase/examples/coupon.mjs` to try a disposable example before configuring your own code.

## Pick one behavior

Choose an existing export and two commits. In the [coupon example](configuration.md), the parent rejects hour 18 and the candidate accepts it. The public rule allows the coupon at hour 18. Check the rule with the owner of the contract before deciding what to assert.

1. Run `node node_modules/missedcase/dist/cli.js init` once. Existing files are protected.
2. Edit `missedcase.json`. Start with the [complete probe configuration](configuration.md#a-baseline-and-one-extra-assertion). Replace the module path, export, input, expected result and control. Alternatively use [separate test files](test-runners.md). Keep the new assertion out of the baseline.
3. Run the following commands from the root. Substitute a local branch or commit for `main`. For a change already on main, omit `--base main` to use the first parent.

```sh
node node_modules/missedcase/dist/cli.js doctor
node node_modules/missedcase/dist/cli.js check --diff --base main --profile standard
node node_modules/missedcase/dist/cli.js report --format markdown
```

The CLI reads committed source by default. For work in progress use `check --diff --worktree` after reviewing untracked files. A root commit has no parent to verify.

## Interpret the result

A `verified-fix` means the assertion failed on the earlier version and passed on the candidate with passing controls. For `passed-both`, try the exact limit or a value that distinguishes two plausible implementations. If the result is `inconclusive`, inspect discovery, imports, timeouts and the control before changing an expectation.

Compare the original and augmented mutation counts over the same variants. Look for a witness that changes the output while the original suite stays green. Check the requirement before adding a permanent test. Review partial budgets and [replay](replay.md) the run ID with the original inputs available.

The command writes local reports in `.missedcase/`. Treat them as project data. [CI](ci.md) deliberately uploads a subset of those files.
