# Compare mutation detection across revisions

In a trusted Git repository, configure a baseline suite, fetch the reference branch and run:

```sh
missedcase regressions --base main
```

MissedCase resolves the merge base of main and HEAD. It runs the selected suite from each revision against its own code, first without mutations, then with synthetic edits. Only committed files participate. Use a reviewed configuration for both revisions. Changes to the configuration itself are not compared. Use file-based test runners to observe changes to tests. Probe inputs come from the shared configuration.

The JSON output includes both revisions, suite fingerprints, execution budgets and mutation locations. A loss means the previous suite consistently caught an edit and the current suite consistently missed that same edit. Other dependencies may also have changed, so inspect the cause before blaming a test. Existing survivors and gains do not offset losses. The command does not enforce absolute score thresholds or add extra cases to the baseline.

- Exit 0 means at least one complete comparison with no losses.
- Exit 1 means at least one verified loss. Inspect incomplete for remaining gaps.
- Exit 2 means missing or ambiguous evidence, a failing baseline, an invalid configuration or an exhausted budget without a confirmed loss.

Matching requires the same source path, file content hash, edit position and operator change. Even a whitespace edit can prevent a match. Use this command for test-only changes or narrow include to stable modules. Use scan or check for new and edited code. A source file with no eligible mutations contributes no comparison. Empty comparisons never pass.

This experiment runs the full selected scope with generic mutation ordering. The configured budget applies separately to each revision. Local dependency mode requires matching lockfile fingerprints. Only run code you trust on both revisions.
