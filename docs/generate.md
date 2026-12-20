# Generate a verified regression test

Run `missedcase check` in a trusted repository and copy the full run ID from the result. Select an export case with a `verified-fix` verdict. The command below assumes the case has ID `C1`. Replace `MC-RUNID` with the saved ID.

```sh
missedcase generate MC-RUNID --case C1
```

Omit `--case` when only one case qualifies. Use the same `--config` as the check. The command prints a standalone Node test. Review the source before saving it as a new `.test.mjs` file at the project root. Its import path is relative to that directory. For example, after saving a test for C1, run `node --test missedcase-C1.test.mjs` on the fixed checkout.

With `--json`, the result includes the suggested filename (`file`), `source`, `caseId`, snapshot tree fingerprints (`before` and `after`) and the number of `repetitions` per snapshot. MissedCase leaves your checkout untouched. Shell redirection can overwrite files and change a recorded working tree before verification starts.

## What the proof covers

MissedCase checks the configuration and runtime fingerprints, reconstructs the saved Git snapshots and repeats the direct assertion and its control. It builds the test from the local contract, then runs the exact generated file in disposable copies with Node's test runner. Every attempt must fail at the test assertion before the fix and pass after it. Imports, setup errors, timeouts and skipped tests cannot establish this. The saved process and time budgets apply to generation, which needs six process launches per repetition.

Only use trusted code and dependencies. Node tests run with your account's permissions. A matching fingerprint does not make a repository trustworthy.

The test checks one declared JSON input and expected output. The case must use verification mode and direct equality. Fixed clocks, ignored fields, special observations, reference implementations, named tests, property failures and synthetic mutations are unsupported. A passing test cannot establish that the requirement itself is correct. The generated source includes your criterion, arguments and expected value. Check for private data before sharing.
