# CLI reference

Use Node.js 24.12 or later. Run from a trusted Git root unless using a standalone plan with `matrix`, `stateful` or `metamorphic`. Examples use the local binary from the [installed tarball](../README.md). If your shell lacks `node_modules/.bin` on its path, replace `missedcase` with `node node_modules/missedcase/dist/cli.js`. Use `--version` or `--help` to inspect your installation.

```sh
missedcase init
missedcase doctor
missedcase check --diff --profile quick
missedcase report --format markdown
```

Skip `init` if you already have a [configuration](configuration.md). Review the selected files before executing project code.

| Command | Effect |
| --- | --- |
| `stateful --config FILE` | [Exercise sequences](stateful.md) and reduce a reproducible failure. Experimental. |
| `metamorphic --config FILE` | [Test output relationships](metamorphic.md) on transformed inputs. Experimental. |
| `mock-audit [--diff]` | [Inspect mocked outputs](mock-audit.md) without running tests. Experimental. |
| `quality [--diff]` | [Group evidence by file](quality.md) using one snapshot. Experimental. |
| `pr-review --base REF` | [Preview inline comments](pr-review.md) on reproducible changed-line findings. Experimental. |
| `post-review MC-ID --repo OWNER/REPO --pr NUMBER` | [Send an inspected draft](pr-review.md#optional-submission) to the selected GitHub PR. Experimental. |
| `refactors [--diff] [--base REF]` | [Review tests sensitive to refactors](refactors.md) using generated edits or isolated module changes. Experimental. |
| `init` | Create a configuration for Vitest, Jest or Node. Existing files are preserved. |
| `scan` | [Discover new assertions](scan.md) and check trusted changes without init. Add `--scan` to replay or generate for these runs. |
| `generate MC-ID --case C1` | [Verify and print a node:test file](generate.md) for an explicit export fix. |
| `mcp` | Serve saved report summaries over stdio. See [local integrations](scan.md#local-integrations). |
| `doctor` | Check Node, Git root, HEAD, configuration and local Vitest 5 when selected. When the configuration sets `base`, also check that the ref is available locally, without fetching or changing the checkout. Test discovery happens during a check. |
| `review` | Print criteria and public interface as JSON. Add `--freeze` to save the approved review plan before checking. |
| `check` | Execute configured cases, baseline suite, properties and eligible mutations. Save local evidence and record verified committed fixes. |
| `report [MC-ID]` | Read the latest or specified local run. Choose `--format text` (default), `json`, `markdown`, `html` or `junit`. Output goes to stdout. |
| `replay MC-ID` | Repeat a saved run. Supply the full identifier including `MC-`. |
| `history [--head REF] [--limit N]` | Inspect Git clues and confirmed patterns. Scan 1 to 500 non-merge commits, default 100. Use `--json` for module associations. |
| `history --learn REF --case ID` | Execute a historical boundary case against a fix, its parent and an inverse edit. |
| `memory` | List regression cards. `memory export` prints JSON. `memory forget REG-ID` deletes the named card. |
| `visual` | Run the separate Playwright check and save its report under `.missedcase/visual/`. |
| `hook` | Read a passive Stop event on stdin and return a JSON notification. No edits or automatic retries. |

Use `--config FILE` for a project-relative JSON file with any command except `report`, `post-review`, `mcp` and `memory`. Use `--json` for structured output, `--verbose` for expanded terminal reports or history, and `--no-color` or `NO_COLOR` for plain output.

## Incremental mutations

Run `missedcase check --incremental` or `missedcase scan --incremental` after a trusted local check. Start with a small --max-mutants limit and raise it on the next invocation. The last local report supplies reusable observations. The baseline always reruns. The complete selected snapshot fingerprint, runtime, configuration, runner versions, seed, repetition count, candidate and baseline must match. Any change to a snapshotted file invalidates reuse. This conservative cache does not infer which files import each other.

Only consistent detections and simple survivals without extra cases or search results qualify. Cached entries count toward the mutation selection limit but consume no adapter launches. See budget.reused for their IDs. Replay and regressions run fresh. A tight process budget may prevent a cold replay. Use a fresh run for release decisions, after changing installed dependencies, or when external state or time affects the suite. Never restore reports from untrusted jobs. A content digest is not authentication.

## Independent checks

- [matrix --config matrix.json](matrix.md) checks an explicit decision table without Git.
- [regressions --base main](regressions.md) compares identical mutation sites across two committed revisions. Unmatched evidence is incomplete.

Both experimental commands print JSON and return 0 for a complete pass, 1 for a confirmed finding and 2 for insufficient evidence without a finding.

## Select the comparison

| Check command | Reference | Candidate | Mutation scope |
| --- | --- | --- | --- |
| `check` | First parent, if present | HEAD | All selected source |
| `check --diff --head topic` | First parent of topic | topic | Changed lines |
| `check --base main` | Merge base of main and HEAD | HEAD | Changed lines |
| `check --worktree --diff` | HEAD | Working files, including non-ignored untracked files | Changed lines |

The table assumes no configured `base`. A configured base changes the reference to the merge base. Add `--diff` explicitly for that setting. A command-line `--base` implies `--diff` and takes precedence. A working snapshot always starts from HEAD. Diff scope restricts mutation candidates only. All configured cases and baseline tests still run within budget.

## Control verification

- `--profile quick|standard|deep|local`, `--timeout MS`, `--max-processes N`, `--max-mutants N`, `--max-iterations N` and `--repetitions N` set [resource limits](configuration.md#budgets). Zero mutants disables mutation.
- `--seed N` accepts 1 through 2147483647. `--strategy generic|history` chooses mutation ordering.
- `--min-score PERCENT` requires an original-suite mutation score between the specified threshold and 100. A missing score leaves the requirement incomplete.
- `--ci` also saves `.missedcase/summary.md` and `.missedcase/junit.xml`. Use `--json` to print the complete report alongside those files.

## Interpret the exit code

`check` returns **0** for completed checks, **1** for a repeated failure or missed threshold and **2** for incomplete evidence or invalid input. Failure takes precedence when work also remains pending. Inspect `budget.pending` in either case. A verified fix or a surviving mutation alone does not fail a check.

A matched `replay` returns the reproduced code, including 1 for a reproduced failure. Divergence returns 2. Reading a valid `report` returns 0 regardless of its saved verdict. The passive `hook` returns 0 even if verification needs attention.

## Compatibility in 1.x

Automations can rely on the documented flags for `init`, `doctor`, `check`, `report` and `replay`, the exit codes above, and the version 1 configuration and report schemas shipped in `schemas/`. Breaking changes to these interfaces require a new major release. The schema version and CLI version advance independently. Passing JSON Schema validation alone cannot check every cross-field rule or local dependency.

Use `check --json`, `report --format json` or `replay MC-ID --json` for a full report. Check for `schemaVersion` before reading observations. An invocation that fails before producing evidence can return an error object with `error` and `exitCode` instead. A completed check with exit code 2 can still provide a report with partial evidence. Treat identifiers as opaque. Avoid parsing prose, terminal colors, HTML or Markdown.

Reading a report and reproducing it are separate operations. Keep the original CLI archive, Node version, platform, dependencies, configuration, revisions and local evidence for replay. A patch release can change classifications, timing or mutation selection. Run IDs need not match across tool versions.

Project DNA ranking and learning, regression cards, agent hooks and visual checks remain experimental. Their storage layouts and behavior can change within 1.x. The CLI is the supported entry point. Files under `dist/` are internal modules.
