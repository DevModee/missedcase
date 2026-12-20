# Running existing tests

Use a test runner when the behavior already has a project-specific fixture, setup or assertion. Use an export case instead when the contract specifies a JSON input and expected output. An export case can preserve both observations directly.

## Keep the original suite and the regression test separate

Suppose the original suite in `tests/original.test.ts` checks a coupon before and after its expiry. A new test in `tests/expiry.test.ts` checks the exact boundary. Keep the original suite as the mutation baseline to measure what the new test adds.

```json
{
  "version": 1,
  "suite": { "runner": "node", "files": ["tests/original.test.ts"] },
  "cases": [
    {
      "id": "C1",
      "criterion": "A coupon is valid at its exact expiry time.",
      "module": "src/coupon.ts",
      "runner": "node",
      "test": "tests/expiry.test.ts",
      "assertion": "accepts the exact expiry",
      "control": {
        "test": "tests/original.test.ts",
        "assertion": "accepts one minute before expiry"
      }
    }
  ]
}
```

Use the exact, case-sensitive **leaf test title**. For example, in `describe("coupon", ...)` with `test("accepts the exact expiry", ...)`, omit the suite name. Choose one title per criterion and put **one behavioral assertion** in that test. A title identifies a test. It cannot tell which of several expectations expresses the requirement.

Each named run executes the whole selected file. Give the control its own file so a failure of the regression test cannot also fail the control. A missing, duplicated or skipped title leaves the result inconclusive. So does an unrelated failing test. For an ordinary suite, unrelated skips and TODOs are counted separately and at least one test must run.

## What counts as a failure

All adapters check the discovered files, structured runner events and exit code. A runner exiting with code 1 is insufficient. A recognized assertion must originate in the test file. A missing import, syntax error, arbitrary throw, failed setup, timeout, empty discovery or broken reporter cannot establish a regression. Errors thrown by a helper in another module are deliberately conservative. Move the assertion into the test and have the helper return its observation.

- **Node** uses [node:test events](https://nodejs.org/docs/latest-v24.x/api/test.html#test-reporters) and the structured error from `node:assert/strict`. Test files must run directly in Node. Use [erasable TypeScript syntax](https://nodejs.org/api/typescript.html) and explicit import extensions. One test file runs at a time.
- **Vitest** requires a local Vitest 5 installation and `"dependencies": "local"`. Set both `runner` fields to `"vitest"`. The adapter reads [test case results](https://vitest.dev/api/advanced/test-case) using a [custom reporter](https://vitest.dev/guide/advanced/reporters). It recognizes ordinary `expect` comparison failures or Node assertion failures with actual and expected fields and a mapped test location. Expected failures, multiple attempts, unsupported matchers and ambiguous error origins can make a run inconclusive. It requests one worker thread, isolated files, no updates to snapshots, no retries and disabled runner caches. Browser mode and type checking are separate tasks.

The failure identifier is a SHA-256 digest of the relative test file, title and assertion position. The report omits titles from runner output, stack traces, console logs and assertion values. The configured criterion and named assertion are still part of the case definition. Use synthetic inputs and safe titles.

## Jest

Install Jest 30 locally and use `"runner": "jest"` in the suite and each named Jest case. Keep `"dependencies": "local"`. For example, the following selects existing tests in a CommonJS project.

```json
{
  "version": 1,
  "suite": { "runner": "jest", "files": ["tests/**/*.test.js"] }
}
```

MissedCase runs explicit test paths in band with the configured seed, CI mode and snapshot updates disabled. The project's Jest configuration must already handle its file types and transforms. The adapter uses the default Jest Circus runner. It recognizes a single matcher failure with a test-body stack frame in the selected file. Retries, expected failures, snapshot failures, hook errors and incomplete stacks can leave results inconclusive. Keep assertions directly in the test. Jest transforms may change offsets, so ghost-test coverage attribution is disabled for Jest.

## Limits

Use trusted checkouts and dependencies. Tests, setup hooks and runner configuration execute with the process user's permissions. A disposable copy protects the source tree from ordinary mutations. It cannot prevent a deliberately dishonest test from forging evidence. A test may also pass without checking anything. Compare its sensitivity to controlled changes and inspect the assertion.

Vite can transform test and source code before execution. Raw V8 offsets in a transformed module may refer to a different string. Do not infer coverage of an original branch from such offsets without a verified mapping.
