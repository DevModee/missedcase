# Test quality by file (experimental)

Run `missedcase quality` from a trusted Git root with a [configuration](configuration.md). Use `missedcase quality --base origin/main --json` to focus on changed files, or `missedcase quality --worktree --diff` for uncommitted changes since HEAD.

The command takes one snapshot and runs the configured checks, [mock audit](mock-audit.md) and eligible [refactor checks](refactors.md). With a base, it generates small rewrites on changed lines of the candidate. Use standalone `refactors --base REF` to substitute an actual module from another revision.

Start with a survivor marked `witnessed`. The original suite passed even though an additional example distinguished two results. Check which result the requirement calls for and add an assertion. A survivor without a witness needs investigation. An edit marked `review` means that repeated assertions failed while sampled outputs matched. Inspect side effects and the named test before changing it.

## Reading the map

- `files` groups case and property verdicts, mutation outcomes, threshold status and generated edits by source file. The diff includes files with added or replaced lines. The export inventory covers each whole selected file.
- `withoutExplicitCheck` lists directly exported functions and functions assigned to exported variables without a matching direct case or property. Named suite tests, re-exports, class methods, CommonJS assignments and inferred calls are outside this inventory. A listed function may have extensive test coverage. A declared case can also fail or remain inconclusive. Inspect its verdict.
- `unavailable`, `skipped` and `no-results` distinguish disabled or blocked mutation analysis, skipped sources and files without observed variants. Check `budget.pending` before interpreting a short list. `refactors: null` means the phase did not run. It requires a passing configured suite, enabled mutation analysis, a supported test runner and a direct verification case in scope.
- `mocks.findings` points to test files and their imported module specifiers. In diff mode only changed test files are scanned. Static hints do not affect the mutation score.

Limits such as `--timeout`, `--max-processes` and `--max-mutants` apply separately to the check and refactor phases. No saved report is required or overwritten. Exit 1 preserves failed checks or thresholds. Incomplete evidence otherwise returns 2. Advisory findings alone return 0. JSON output includes both phase budgets when applicable.
