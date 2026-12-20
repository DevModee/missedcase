# Configuration

Use the [extended configuration schema](../schemas/missedcase-config.v1.1.schema.json) and [extended report schema](../schemas/missedcase-report.v1.1.schema.json) for new features. The original v1 files remain pinned for existing consumers. Both revisions use version 1. Set `"extendedOperators": true` to include nullish defaults, rounding and expanded historical ranking. Scan enables this by default outside reviewed plans.

For a direct case set `"observe": "RangeError"` and use either `"returned"` or `"RangeError"` as both the primary and control expected outcomes. TypeError and SyntaxError work the same way. Only the exact selected constructor thrown by the call counts. Import failures and other exceptions are inconclusive. This tests the outcome category alone. Use a separate equality case for the return value. For numeric outputs `"observe": "numberKind"` accepts the strings finite, NaN, Infinity, -Infinity or -0. These modes exclude compare, ignored fields and finite-domain equivalence checks.

Place `missedcase.json` at the Git root or use `--config` with a relative JSON path. The [version 1 schema](../schemas/missedcase-config.v1.schema.json) describes individual fields. The CLI also checks references, uniqueness and combinations of settings. Run `missedcase doctor` after editing. Unknown keys are rejected.

## A baseline and one extra assertion

This configuration expects an exported `accept(hour)` function in `src/coupon.ts`. The baseline tests hours 17 and 19. The case checks 18 and uses 19 as a control that must already pass.

```json
{
  "version": 1,
  "dependencies": "none",
  "include": ["src/**/*.ts"],
  "suite": {
    "runner": "probe",
    "tests": [
      { "id": "early", "module": "src/coupon.ts", "export": "accept", "args": [17], "expected": true },
      { "id": "late", "module": "src/coupon.ts", "export": "accept", "args": [19], "expected": false }
    ]
  },
  "cases": [
    {
      "id": "C1",
      "criterion": "Accept through hour 18.",
      "module": "src/coupon.ts",
      "export": "accept",
      "args": [18],
      "expected": true,
      "boundary": "inclusive",
      "control": { "args": [19], "expected": false }
    }
  ]
}
```

For `check`, select at least one of `suite`, `cases` or `properties`. IDs across all three must be unique, start with a letter and use at most 64 ASCII letters, digits, underscores, dots or hyphens. Use forward slashes in paths and globs.

## Choose the evidence

- **Suite.** Use up to 250 explicit `probe` tests or select existing files with `{"runner":"node","files":["tests/original.test.ts"]}`. The other file runner is `vitest`. Keep new regression tests outside the baseline to measure their added sensitivity. Only a passing suite enables mutations.
- **Cases.** Up to 100. Direct cases call an export with up to 32 JSON arguments. An expected value and criterion are required for `intent: "verify"` (default) or `"intentional"`. The latter marks a changed output that satisfies the new expectation as intentional. For `"compare"` omit `expected` and keep the control's expected output. A difference needs review. Set `reference` to a second `{"module":"src/old.ts","export":"accept"}` in the candidate to compare implementations. Use `ignoreFields` only for irrelevant top-level object keys. The same normalization applies to controls and repeated observations.
- **Named cases.** Use a separate test and control file with exact leaf titles. See [runner examples](https://github.com/DevModee/missedcase/blob/main/docs/test-runners.md).
- **Properties.** Up to 32 [generated contracts](https://github.com/DevModee/missedcase/blob/main/docs/properties.md) with explicit input generators, preconditions and checks.
- **Domains.** For survivor analysis, supply one `{"case":"C1","inputs":[[17],[18],[19]],"scope":"sample","justification":"Hours around expiry"}` per selected direct case in `domains`. Include the case input. A complete domain must include the control and every allowed input. Use `sample` when unsure.
- **Review.** Add `{"source":"SPEC.md","interface":"accept(hour: number): boolean","isolation":"contract-only","seen":["spec","interface"]}` as `review` for a reviewer with only those materials. Put `C1: Accept through hour 18.` on its own line in the specification. Match every case and property ID and criterion exactly. Run `missedcase review --freeze` before checking. Use `shared` when code, history, tests or the patch were visible, or `unknown` if unsure.
- **Visual.** A [visual plan](https://github.com/DevModee/missedcase/blob/main/docs/visual.md) runs separately via `missedcase visual`.

## Per-file mutation thresholds (unreleased)

Add rules to the existing configuration. Use the [v1.2 config](../schemas/missedcase-config.v1.2.schema.json) and [report](../schemas/missedcase-report.v1.2.schema.json) schemas for this source build. The published npm 1.1.0 CLI does not read this option.

```json
{
  "version": 1,
  "suite": { "runner": "node" },
  "minScore": 60,
  "fileThresholds": [
    { "pattern": "src/payments/**/*.ts", "minScore": 90 },
    { "pattern": "src/payments/charge.ts", "minScore": 95, "maxSurvivors": 0 },
    { "pattern": "src/auth/**/*.ts", "minScore": 85, "maxSurvivors": 1 }
  ]
}
```

Run `missedcase check --diff --base main --ci` on a trusted branch. In the composite Action set `enforce: 'true'` to block on failure or incomplete evidence. Rules apply independently to every selected source file, using repository-relative globs and forward slashes. The highest minimum and lowest survivor cap win. In the example charge.ts allows no survivors even if the global score passes. The global score still includes protected files. The CLI --min-score flag only changes that aggregate requirement.

- A file passes when the original suite detects at least the required percentage of executable mutations and meets the optional survivor cap. Additional assertions are reported separately. Proven domain equivalents are excluded.
- A missed minimum or exceeded cap returns 1. An exceeded cap is definitive even when more work remains. An incomplete file cannot pass based on a partial percentage. Missing executable results, disabled mutations and unresolved variants leave the check incomplete (2), unless a failure takes precedence.
- Only selected files participate. Diff runs require added or modified source lines. Deleted files and unmatched patterns do not block unrelated changes. Check the file list in mutation.files to catch typos. The CLI reports when no rules matched.
- Protected files take turns before unprotected files. Historical ranking orders candidates within each turn. Narrow the scope or raise the budget if candidates remain. Replay preserves the executed order.

The design takes cues from [Jest path-specific coverage thresholds](https://jestjs.io/docs/configuration#coveragethreshold-object) and [StrykerJS mutation score thresholds](https://stryker-mutator.io/docs/stryker-js/configuration/#thresholds-object). MissedCase counts surviving mutations per file.

## Execution settings

`base` names a Git reference. `include` defaults to JS, TS and their module and JSX variants. `exclude` defaults to an empty list. Both filter mutation and history sources. They do not shrink Git snapshots or select tests. `strategy` defaults to `generic`. Choose `history` to prioritize compatible learned inversions. `minScore` is optional, from 0 through 100.

`dependencies` defaults to `local`, sharing the installed root `node_modules` with temporary copies. Use `none` for self-contained exports. Vitest requires `local`. The default seed is 42. Set `clock` to a UTC instant such as `"2026-01-01T18:00:00Z"` to fix the export worker's current Date. Test runners manage their own clocks.

## Budgets

| Profile | Total ms | Per process ms | Launches | Mutants | Iterations | Repetitions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| quick | 30000 | 20000 | 36 | 3 | 40 | 3 |
| standard (default) | 120000 | 20000 | 120 | 12 | 200 | 3 |
| deep | 600000 | 60000 | 600 | 64 | 2000 | 5 |
| local | 120000 | 20000 | 120 | 0 | 0 | 3 |

Choose `profile`, then override individual fields in `limits` with `timeoutMs`, `processTimeoutMs`, `maxProcesses`, `maxMutants`, `maxIterations` or `repetitions` (2 through 10). CLI overrides win over configuration. Local mode always disables mutation and input generation. A two-sided case with three repeats needs twelve launches for its controls and assertions. Property generation and finite-domain checks share the iteration budget. The CLI makes zero model calls. `maxModelCalls` and `maxTokens` are reserved settings and cannot control an external agent.

## Optional attribution

Omit `agents` to leave attribution unknown. With consent, use a private configuration containing `"agents":{"consent":true,"participants":[{"role":"verifier","model":"local-verifier","version":"1","phase":"review"}]}`. Roles are `implementer`, `test-author` or `verifier`. The CLI saves participant details under `.missedcase/agents/` and records `local-only` in the report. Keep that configuration out of version control and retain it for replay.
