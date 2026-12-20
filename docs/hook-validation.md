# Testing Stop delivery on Windows

On 2026-12-20, Claude Code 2.1.332 delivered two [Stop events](https://code.claude.com/docs/en/hooks#stop) in two noninteractive sessions. The first produced one MissedCase regression report. The second left that report byte-for-byte unchanged. The test used Windows, Node 26.15.1, the [0.1.0-alpha.1 archive](https://github.com/DevModee/missedcase/releases/tag/v0.1.0-alpha.1) and the [project-local command](agent-skills.md#optional-completion-hook).

The [0.2.0-beta.1 archive](https://github.com/DevModee/missedcase/releases/tag/v0.2.0-beta.1) passed the same two-session check with the same client and runtime. The beta recorded `MC-AF1CCE482B75B0647118`. This ID identifies the observed run in the temporary fixture, which the script removes on exit.

## Repeat the check

Use a trusted checkout with dependencies installed via `npm ci --ignore-scripts`, Git for Windows with Bash, Windows tar and a trusted local Claude Code executable. Download the release archive to the repository root. Run in PowerShell in a disposable environment with external network access disabled and loopback available.

```powershell
node scripts/test-hook-client.mjs .\missedcase-0.2.0-beta.1.tgz (Get-Command claude.exe).Source (Get-Command git.exe).Source
```

The [script](../scripts/test-hook-client.mjs) verifies the archive's SHA-256, extracts it under a fresh Git fixture in `.scratch/hook-lab/` and uses the checkout's installed dependencies. It sets a temporary home and client configuration directory, passes a limited environment and removes the fixture on exit. It never installs hooks in the caller's project.

The installed client runs with `--setting-sources local` and reads `.claude/settings.local.json` in the fixture. A loopback HTTP server returns a fixed text reply as server-sent events. The client receives a synthetic placeholder for authentication. No hosted inference or real account is required. A preliminary run with `--bare` produced no report. The [CLI reference](https://code.claude.com/docs/en/cli-reference) explains that bare mode skips hook discovery.

## Assertions

1. An independent observer appends a single digit for each nonrecursive Stop. The script checks one event and one loopback reply per session.
2. The committed export accepts hour 18. An uncommitted edit rejects it. The control checks hour 19. MissedCase must record three `true` observations before the edit and three `false` observations after it for C1.
3. The report must record exit code 1 for the regression. Both client sessions must exit successfully. The synthetic reply must be absent from the report.
4. After the second session, only one run directory may exist. The original report must be intact, the hook lock released and the only Git change the fixture's deliberate edit.

This covers command delivery and passive completion for the tested client and launch mode. Interactive trust prompts, display of the notification, model behavior, other clients and other versions remain outside this check.
