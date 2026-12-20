# Contributing to MissedCase

A small reproducible case is the most useful starting point. Include the rule, two revisions or a synthetic fixture, the expected observation and a passing control. Use public or invented data. For private reports see [Security](SECURITY.md).

Use a supported Node runtime, npm and Git. From a trusted checkout run the following.

```sh
npm ci --ignore-scripts
npm run verify
npm run test:package
```

The last command installs the local archive into an empty temporary project and checks the published entry point. For browser tests install Chromium with `node node_modules/playwright/cli.js install chromium --only-shell` and set `MISSEDCASE_VISUAL_TESTS=1` before verification.

Keep changes focused. Add a failing test for a bug, then verify the fix and one negative control. For new evidence fields, update the runtime schemas and run `node scripts/schemas.mjs`. Explain compatibility and what remains inconclusive. Keep reports, scratch clones and local configuration out of commits. See [the benchmark protocol](docs/benchmarks.md) before changing an evaluation. Preserve the original selection and publish adverse results.

Use short imperative commit messages. In your pull request include the commands you ran and any environment you could not check.
