# Scan trusted changes

Use a build containing these commands. From a trusted Git root with installed dependencies, run:

```sh
missedcase scan
missedcase scan --worktree --profile quick
missedcase scan --base main --ci
missedcase replay MC-RUNID --scan
```

Replace MC-RUNID with the printed identifier. No configuration file is created. The default comparison is HEAD against its first parent. With no parent the whole selected suite and source are eligible. Use --worktree for local edits. The default runner comes from dependencies or devDependencies in the local package.json, in order of preference Vitest, Jest, then node:test. Explicit suite settings win. Install the runner locally before starting.

Discovery looks for new literal top-level test or it titles in changed test files and a single changed relative module present on both sides. Static imports and simple CommonJS variable bindings are supported. An unchanged test file supplies a separate control. Inspect the control and the selected module before relying on the result. A title is evidence of a newly named test, not a guarantee about its purpose. Nested suites, dynamic titles, aliases and multiple failing tests can require manual configuration. A reviewed plan or probe suite keeps its explicit cases.

When new assertions are discovered, only unchanged test files form the mutation baseline. Tests in edited files are excluded from that baseline even if some individual tests are unchanged. Otherwise the selected candidate suite is the baseline. Read settings.scan for counts and skipped discovery reasons. Zero discovered assertions cannot establish a regression fix. A passed-both verdict means the test did not reproduce a failure on the earlier revision. It does not fail CI by itself.

The composite Action accepts `scan: 'true'` with a locally installed scan-capable CLI. Pass the PR base SHA as `base` and fetch both revisions with credentials disabled. Only run on trusted changes without secrets. The action does not approve, merge or comment on PRs.

## Local integrations

Use `missedcase report --format html` for a standalone report with expandable observations and a filter for detected variants. No scripts or remote assets are needed.

Start `missedcase mcp` in the project root as a stdio server. For example, configure a client to launch node with absolute arguments pointing to the installed dist/cli.js and then mcp. Use a trusted executable and set the working directory to the Git root. The server negotiates protocol 2025-06-18 and exposes only missedcase_report with an optional id. It reads validated reports and returns verdicts and up to 50 non-detected locations. It cannot run tests. File paths and case IDs may reach the client or its provider. Review them before connecting.

The optional VS Code integration is in [integrations/vscode](https://github.com/DevModee/missedcase/tree/main/integrations/vscode). Build separately from the same source revision.
