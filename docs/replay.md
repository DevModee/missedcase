# Replay a saved check

Each `MC-` identifier names a run with all its cases. Copy the full ID from a previous check, including all 20 uppercase hexadecimal digits. Replace `MC-ID` in these examples.

```sh
missedcase report MC-ID --format markdown
missedcase replay MC-ID
missedcase report MC-ID --format json
```

`report` reads saved evidence. `replay` executes trusted local code again. If the original check used an alternate configuration, pass the same `--config FILE` to replay.

## Restore the inputs

1. Keep `.missedcase/runs/MC-ID/missedcase-report.json`. The latest report at `.missedcase/missedcase-report.json` is a convenience copy. To transfer a trusted CI report, restore it under the matching run directory.
2. Restore the project configuration, selected commits and blobs, lockfiles and installed dependencies. The saved candidate must be reachable from your current HEAD. Use the same MissedCase, Node and applicable Vitest versions, operating system and architecture.
3. For a frozen review, retain the specification and matching `.missedcase/reviews/` receipt. Preserve exact test and control bytes. For `--worktree`, restore the recorded HEAD and working files, including participating untracked files. The report stores fingerprints, so a checkout alone cannot restore local edits.

The CLI checks the schema, run ID, environment, settings and review plan. It recreates commands using local adapters. Logged arguments remain inert. Replay uses the recorded case order and checks the recorded mutation selections against the current source scan. Changes to local cards or learned priorities need not change the experiment.

A saved property counterexample runs directly against the recorded check in fresh processes. Other properties can regenerate their inputs. No model call is needed.

## Understand a match

Before displaying or replaying a report, MissedCase derives the status, exit code and reproducibility label from its observations and budget. It rejects inconsistent labels, limits and partial flags. This catches accidental edits. Anyone able to rewrite the entire report can also change the evidence and recompute the identifier.

A replay matches when the recomputed ID and exit code agree. The ID covers environment, settings, review, baseline, cases, properties and mutation observations. It omits timings, the creation date and attempt logs. A digest cannot authenticate the person or process that produced a report. Only replay trusted evidence and code.

After a completed comparison, inspect `.missedcase/runs/MC-ID/replay.json` for `matched` and the repeated report. A reproduced failure still returns 1. Divergence returns 2. An input mismatch can stop replay before a comparison is written. Restore the original inputs or run a new check and preserve both IDs.
