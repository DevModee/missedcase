# Mock audit

A checkout test can pass even if the shipping calculation breaks. In this Vitest example, the assertion reads the value that the test itself supplied.

```ts
import { expect, test, vi } from "vitest";
import { fee, total } from "./shipping";

vi.mock("./shipping", async (original) => ({
  ...(await original<typeof import("./shipping")>()),
  fee: vi.fn().mockReturnValue(5),
}));

test("shipping", () => {
  expect(fee(20)).toBe(5);
  expect(total(20)).toBe(25);
});
```

Mock audit flags the assertion on `fee`. The factory leaves `total` intact, so its assertion gets no finding. To test the shipping rule, import the real `fee` in a separate test file and mock only its external dependencies. Check that the test fails when you change the rule.

## Run locally

```sh
missedcase mock-audit
missedcase mock-audit --diff --base main --head HEAD --json
missedcase mock-audit --diff --worktree
missedcase mock-audit --config missedcase.json
```

Run from a Git root. The command reads test source without running the tests, loading project modules or changing files. It checks JavaScript and TypeScript files matched by `suite.files`, using the default test globs when the config or file suite is absent.

By default the audit reads the selected revision, usually HEAD. `--diff` checks whole test files added or changed since the first parent. Passing `--base` enables diff mode and compares with the merge base. On an initial commit all matching files qualify. With `--worktree`, local changes including untracked, non-ignored files are available. The default comparison for a working tree is HEAD. A changed mock can affect an unchanged assertion elsewhere in the file.

## Reading a finding

Each finding reports the file, one-based assertion line and column, mock line, module specifier, original export name, framework and reason. JSON also includes the revision, snapshot fingerprint, number of scanned files and skipped paths. Findings are advisory and leave the exit status at 0. Files with syntax errors, excessive nesting or more than 1 MiB of source appear in `skipped` and produce exit 2. Check `scanned` before interpreting an empty result.

The audit follows named, default and namespace imports, as well as top-level `const` declarations using destructured or namespace `require`. It matches literal module names within one file and checks lexical bindings. It recognizes top-level `vi.mock` and `jest.mock` calls, explicit `vi.fn` or `jest.fn` properties in object factories, and requests for automatic mocking. It follows a direct call in `expect`, optionally through `await` or one simple `const` binding. Assertions about call counts and arguments are outside this check.

Review automatic mocks especially carefully. Manual mocks, runtime overrides, framework configuration and inline wrappers that invoke real code can change what actually executes. Multiple mock declarations or an unmock for the same module suppress that module's findings. Spies, helper functions, setup files, path aliases between different specifiers and arbitrary data flow are outside the analysis. Use a regression or mutation run to check actual detection.
