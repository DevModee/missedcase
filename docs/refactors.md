# Refactor sensitivity (experimental)

A test can fail after an internal call disappears even when callers still see the same result. MissedCase can try a small rewrite or isolate an actual changed module. It checks explicit outputs before suggesting a test for review. Never delete a test based on this signal alone.

## Try a real change

Use a disposable Git repository with Node 24.12 or later. Build the MissedCase source checkout with `npm ci --ignore-scripts` and `npm run build`. Run its `dist/cli.js` with Node from your fixture directory. The published 1.2.0 package predates this command.

Save the following as `ship.mjs`.

```js
export const policy = { price: () => 5 };
export function fee(paid) {
  if (paid) { return 0; } else { return policy.price(); }
}
```

In `ship.test.mjs`, a spy verifies which helper supplied the price.

```js
import test from "node:test";
import assert from "node:assert/strict";
import { fee, policy } from "./ship.mjs";

test("shipping fee", t => {
  const spy = t.mock.method(policy, "price");
  assert.equal(fee(false), 5);
  assert.equal(spy.mock.callCount(), 1);
});
```

Save `missedcase.json` with separate examples of the public behavior.

```json
{
  "version": 1,
  "suite": { "runner": "node" },
  "dependencies": "none",
  "cases": [{
    "id": "shipping",
    "criterion": "Paid orders ship free, other orders cost five units.",
    "module": "ship.mjs",
    "export": "fee",
    "args": [true],
    "expected": 0,
    "control": { "args": [false], "expected": 5 }
  }]
}
```

Commit those three files. Replace `return policy.price();` with `return 5;` in the working copy. Leave the policy export in place. Run:

```sh
node /path/to/missedcase/dist/cli.js refactors --base HEAD --worktree
```

The original test passes, then fails because the spy sees no calls. Both sampled outputs still match. The original suite must pass again in fresh copies. The result is `review`. Check whether consulting a configurable price policy is a real requirement. If it is, add a case with an alternative policy before changing the test. If only the price matters, assert the fee for both order types directly.

## Modes and evidence

- `refactors` tries one generated edit at a time on HEAD. It converts simple if/else returns to conditional expressions, expands returned conditional expressions, or gives a concise arrow an explicit return. Only directly exported functions and const arrows named by eligible cases participate.
- `refactors --diff` limits generated edits to nodes intersecting added lines. Supply `--base main` with `--diff` for a branch comparison, or use `--worktree --diff` for local changes against HEAD.
- `refactors --base main` without `--diff` uses the suite and files at the merge base. It substitutes one selected module at a time from HEAD. Use `--head REF` for another committed revision or `--worktree` for local changes. This mode requires an explicit CLI base. Cross-file changes can break in isolation.
- Supply `--json` for tree and edit fingerprints, sampled differences, failure digests, the first isolated failing test file when available, and budget usage. This standalone command does not modify mutation scores or save a replay ID. Repeat it with the same files and runtime. Use synthetic inputs and inspect output before sharing.
- Use `--profile quick`, `--max-mutants`, `--timeout`, `--max-processes` and `--repetitions` to bound the run. Each sample and each suite runs repeatedly in fresh processes. File isolation can consume additional launches.

Use trusted code and a file-based suite. Each selected export needs at least two distinct inputs from direct verification cases and controls. Extra domain inputs are compared too. Named tests, ignored fields, reference comparisons and special observation modes do not supply output samples. Only JSON return values are compared. Side effects, ordering, calls and untested inputs may be important.

Exit 0 means all attempted edits passed with complete evidence. Exit 1 means a repeated assertion failure merits review. Exit 2 takes precedence for incomplete evidence, including changed sampled outputs, errors, discovery changes, no eligible edits or insufficient budget. A stable suite may never have exercised the edited code. Matching samples cannot prove equivalence.
