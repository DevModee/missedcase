# GitHub Actions

The [Verify workflow](../.github/workflows/verify.yml) runs tests across operating systems, installs the archive on Node 26 and exercises the [composite action](../action.yml). Its evidence job checks the portable path contract in [missedcase.json](../missedcase.json). The workflow badge reports workflow status. The job summary identifies the revision, run ID, observed results and artifact. A commit with no applicable operators has no mutation score.

## Add a check to a trusted repository

Install the release tarball as a dev dependency, commit a reproducible lockfile and configure the [baseline and cases](configuration.md). If the lockfile refers to a local archive, make that archive available at the recorded path in CI. The action runs the installed CLI. It performs no install or build.

```yaml
name: Regression evidence
on: pull_request
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    timeout-minutes: 8
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce
        with:
          node-version: '26.15.1'
          package-manager-cache: false
      - run: npm ci --ignore-scripts
      - uses: DevModee/missedcase@v0.1.0-alpha.1
        id: evidence
        with:
          base: ${{ github.event.pull_request.base.sha }}
          profile: quick
          enforce: 'false'
```

Pin the reviewed action to a full commit in production. The default checkout evaluates the PR merge commit. Setting `base` restricts mutations to the diff from the merge base. Without this input the action scans the configured sources. Set `config` to select another project JSON file. Use unique `artifact-name` values for matrix jobs.

The action uploads the JSON report, Markdown summary and JUnit XML for 14 days. Its outputs are `run-id`, `exit-code` and `artifact-url`. A malformed or missing report fails the action. For valid reports the default is informational. Set `enforce: 'true'` to fail on exit code 1 or 2. An optional `min-score` applies to the original suite. Enforcing a threshold when no variants ran results in incomplete evidence.

Use synthetic data only. Review the [security boundary](../SECURITY.md) before enabling a workflow. Keep fork jobs off privileged runners and never pass secrets to the test environment.
