# Use MissedCase with a coding agent

Start with a concrete question.

> Use the missedcase skill to check whether our existing tests would catch a coupon being rejected at its exact deadline. Use the accepted rule in SPEC.md. Keep the change untouched and give me a local replay ID.

The [skill](../skills/missedcase/SKILL.md) guides the review. The local CLI runs the tests. You can use either the CLI alone or a client that reads the [Agent Skills format](https://agentskills.io/specification). MissedCase requires no model credentials. The host agent can have its own network, privacy and billing policies.

## Install in one project

Follow the [CLI installation instructions](../README.md) first. The commands below assume a local package under `node_modules/missedcase`. From the trusted Git root, inspect the skill, then install it for a single client. Replace `codex` with a target from the table.

```sh
node node_modules/missedcase/dist/cli.js doctor
npx skills@1.11.0 add ./node_modules/missedcase --list --no-telemetry
npx skills@1.11.0 add ./node_modules/missedcase --project --skill missedcase --agent codex --copy --no-telemetry
npx skills@1.11.0 list --agent codex --json
```

This copies the instructions into the project. Review existing files with the same name before installing. Check the resulting `SKILL.md` and `skills-lock.json` before committing them. Refresh the copy when upgrading the CLI. To avoid fetching the third-party installer, copy the entire `skills/missedcase` folder from a reviewed checkout into the appropriate skills directory yourself.

The [skills CLI](https://github.com/vercel-labs/skills) also accepts a GitHub repository as a source. For a public checkout, substitute `DevModee/missedcase` for `./node_modules/missedcase` in the two `add` commands. That fetches instructions from GitHub independently of the installed CLI version. Review the source revision. The installer and npm can make network requests. Setting [`DO_NOT_TRACK=1`](https://github.com/vercel-labs/skills/blob/main/docs/troubleshooting.md#telemetry) disables the installer's telemetry and public audit lookups.

## What was verified

On 2026-12-20, the public repository installation was verified on Windows with Node 26.15.1 and skills 1.11.0. A fresh Git project received the Codex copy, the installer listed it and the file digest matched the checkout. To repeat the project-local installation after reviewing the source, run the command below.

```sh
npx skills@1.11.0 add DevModee/missedcase --project --skill missedcase --agent codex --copy --no-telemetry
```

On 2026-12-19, the skill passed the reference validator (`skills-ref` 0.1.1) and the local skill authoring validator. On Windows with Node 26.7.0, `skills` 1.11.0 discovered the local repository copy. For **each of nine installer targets**, a fresh Git project received a project-scoped copy, the installer listed it as tracked and the SHA-256 of the copied file matched the source. The last column gives the observed parent directory of `missedcase/SKILL.md`.

| Client documentation | Installer target | Observed directory |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/skills) | `claude-code` | `.claude/skills` |
| [Codex](https://developers.openai.com/codex/skills/) | `codex` | `.agents/skills` |
| [Cursor](https://cursor.com/changelog/2-4) and [current skills documentation](https://cursor.com/docs/context/skills) | `cursor` | `.agents/skills` |
| [OpenCode](https://opencode.ai/docs/skills/) | `opencode` | `.agents/skills` |
| [Gemini CLI](https://geminicli.com/docs/cli/skills/) | `gemini-cli` | `.agents/skills` |
| [Antigravity](https://antigravity.google/docs/skills/) | `antigravity` | `.agents/skills` |
| [Antigravity CLI](https://antigravity.google/docs/skills/) | `antigravity-cli` | `.agents/skills` |
| [GitHub Copilot](https://docs.github.com/en/copilot/concepts/customizations/agent-skills) | `github-copilot` | `.agents/skills` |
| [goose](https://goose-docs.ai/docs/guides/context-engineering/using-skills/) | `goose` | `.agents/skills` |

These checks establish installer behavior. They did not exercise live model invocation, the individual clients' permission prompts or a hosted agent. Several clients can share the same project copy. Avoid installing duplicates in alternate discovery paths. For Gemini CLI, check [Google's account transition notice](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/) before assuming a given sign-in still works.

## Separate test design from patch review

Add a `review` block to [the project configuration](configuration.md). Keep the public interface free of implementation details. This example assumes the reviewer has already seen the patch.

```json
{
  "review": {
    "source": "SPEC.md",
    "interface": "coupon(hour: number): boolean",
    "isolation": "shared",
    "seen": ["spec", "interface", "patch"]
  }
}
```

1. Write each rule on its own line in `SPEC.md`, such as `C1: Accept the exact deadline.` Run `node node_modules/missedcase/dist/cli.js review`.
2. Give the resulting brief to a reviewer without source access or prior patch context. Ask for an input that distinguishes plausible interpretations, an expected answer and a control. A reviewer who has already seen the patch should use `shared`. Use `unknown` when exposure cannot be established.
3. Enter the cases and the materials actually seen in the configuration. Use `contract-only` only when the reviewer received just the specification and interface. Run `node node_modules/missedcase/dist/cli.js review --freeze` before revealing the implementation to that reviewer. The digest identifies the plan. It cannot prove what a person or agent saw.
4. Run `node node_modules/missedcase/dist/cli.js check --diff --profile quick --json` for a committed candidate. Pass `--base` with the comparison ref when needed. Add `--worktree` only to include authorized uncommitted files. Keep original suite tests and [new regression tests](test-runners.md) separate. Repeat the reported finding using [replay](replay.md).

Report the exact criterion, the observed difference and any incomplete work. A survivor is evidence about a synthetic change. A broken import cannot verify the historical bug. Keep conversations, model credentials and private examples out of the project and its reports.

## Optional completion hook

For a trusted root-started session, merge this entry into [Codex project hooks](https://developers.openai.com/codex/hooks/) in `.codex/hooks.json` or [Claude Code local settings](https://code.claude.com/docs/en/hooks) in `.claude/settings.local.json`. Keep other hooks intact. Configure it once. A session started in a subdirectory needs a command that first resolves the correct project root. Never register an automatic test command in an untrusted checkout.

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node node_modules/missedcase/dist/cli.js hook",
            "timeout": 60
          }
        ]
      }
    ]
  }
}
```

The hook consumes a Stop event on standard input. Keep the handler passive. A host may interpret a blocking decision or exit code 2 as an instruction to continue the conversation. The host's hook timeout is in seconds. Review the local report for incomplete work. Enabling the hook gives no permission to apply fixes.

The [Windows Stop delivery check](hook-validation.md) used Claude Code 2.1.332 with a fixed local response. Two Stop events produced one regression report on an unchanged snapshot. Delivery by other clients, including Codex, remains unverified.

For clients without a compatible Stop event, run the same check explicitly or use the CI workflow. The CLI already supplies structured local output and replay, so this integration does not need an MCP server or an additional process with persistent access to the repository.
