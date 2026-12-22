# Review changed lines (experimental)

Use a trusted local checkout, fetch the base and topic branches and run the preview without credentials. Select the actual pull request head. A synthetic merge commit will have a different identifier.

```sh
missedcase pr-review --base origin/main --head topic
```

The command runs the configured suite and diff mutations, then repeats the selection on the same committed snapshots. The evidence identifier and exit code must match. A comment requires a surviving variant, repeated passing suite results, a witnessed output difference and a line in an added range relative to the merge base. Boundary mutations (`<=`, `<`, `>=`, `>`) are prioritized before other operators when multiple survivors share a line or more than ten changed lines qualify. There is at most one comment per line and ten per review. An empty list means no qualifying findings. A changed output alone cannot determine the intended behavior.

Review the JSON preview and inspect `missedcase report MC-ID --format json` locally. Replace `MC-ID` with the full returned identifier. The preview updates the latest report and stores a draft under `.missedcase/runs/MC-ID/`. It never sends data. The normal check exit code is preserved, so look at the report and budget even when a preview is available. Limits apply independently to both runs. Missing mutation analysis or a divergent replay stops the preview with exit 2.

## Optional submission

Only send a draft you have inspected and are authorized to post. Use the same trusted local evidence and a trusted CLI installation. Provide `GITHUB_TOKEN` with pull request write permission only to this separate step. Substitute the target repository and PR number.

```sh
missedcase post-review MC-ID --repo owner/project --pr 42
```

This command reconstructs the comments from the saved report, checks the draft, and requires an open PR with the original base tip and head. It submits a single [GitHub review](https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request) with the event `COMMENT`. It cannot approve, request changes or merge. Paths, lines, operators, columns and evidence identifiers are shared. Sample inputs, outputs and test titles stay local.

A local fingerprint detects accidental changes. It cannot authenticate artifacts supplied by a contributor. Never pass untrusted artifacts, dependencies or a fork checkout into a privileged workflow. The shipped Action does not invoke submission. GitHub may reject lines if its diff differs or the branch moves during submission. Check the PR before retrying a timeout. Repeating a successful submission can duplicate comments.
