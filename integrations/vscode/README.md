# MissedCase for VS Code

Review the latest local mutation results in the Problems panel. A warning means the original suite missed an edit. An informational entry means an additional case caught it. Neither proves a real bug.

## Install from source

With Node.js 24.12 or newer on PATH, run these commands from this directory. Packaging requires access to npm for VSCE. The extension has no runtime dependencies of its own.

```sh
npx --yes @vscode/vsce@3.6.2 package --no-dependencies --out missedcase.vsix
code --install-extension missedcase.vsix
```

In a trusted local Git project, install MissedCase locally as a dev dependency and run a check with mutations enabled. Open the repository root in VS Code. Run **MissedCase: Inspect Latest Report** from the Command Palette. In a multi-root workspace, pick the project first.

The command runs `node node_modules/missedcase/dist/cli.js report --json` in the selected root. It does not install dependencies, run tests, or contact a remote service. Trust the local package and Node installation before using it. No report command strings are executed.

Diagnostics show only surviving mutations from schema v1. Missing files, unsaved edits and mismatched source hashes are skipped. LF reports also match CRLF checkouts. Editing a document clears its diagnostics. Rerun the command after saving and checking again. The extension reads one report at a time and does not watch external filesystem changes. Remote and virtual workspaces are unsupported.

## Check the integration

After running `npm ci` and `npm run build` at the repository root, run `npm test` here. The test creates a temporary Git repository, invokes the built CLI and checks the source location and stale-file handling. It does not launch the graphical editor.
