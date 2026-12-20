# Limits of MissedCase

See the [1.x compatibility policy](cli.md#compatibility-in-1x) for the supported interfaces and experimental features.

**Run only trusted code.** Temporary copies isolate ordinary edits. Tests, dependencies, setup code and browser pages can still perform actions with the host's permissions. Export workers use Node permissions to restrict accidental access. Treat untrusted contributions as requiring a separate disposable environment with no credentials, restricted network access and no writable access to the original checkout.

## What can change a result

- **Source selection.** The CLI needs a Git root and locally available revisions and blobs. Git snapshots skip symbolic links, submodules, common private files, dependencies and selected caches. Working snapshots may reject links. Nonportable paths and case collisions can stop a run. Each snapshot is limited to 20,000 files and 128 MiB. Mutation globs do not reduce these limits.
- **Runtime.** The local dependency mode links the root installation into temporary copies. Different lockfiles can prevent a two-sided comparison. Matching lockfiles cannot prove the installed files are identical. No per-revision install, build or custom shell command runs automatically.
- **Direct calls.** Use Node-loadable JS or erasable TypeScript and small synthetic JSON inputs. Direct outputs must survive a JSON round trip unchanged and serialize to at most 65,536 characters. Throws, class instances and unsupported values need a dedicated named assertion. Test titles can identify a failing test but cannot distinguish every expectation inside it.
- **Repeatability.** UTC, a V8 seed and repeated launches reduce some variability. The optional clock affects current Date in export workers. It leaves timers, external services and runner clocks uncontrolled. Multiple probes, domain inputs or generated examples in one worker can share state. A finite number of passing repeats cannot prove stability.
- **Evidence.** A reviewed specification can be incomplete. Review exposure is self-reported. A passing example covers that input. A synthetic detection shows sensitivity to an edit. Historical attribution needs evidence across revisions. Finite-domain exclusions depend on the declared domain. Project DNA currently learns only typed comparison boundaries.
- **Resources.** The process count measures adapter launches. Peak controller and export-worker memory are separate observations. Git, file copying, cleanup and descendants can add time or memory outside those measurements. Adapter stdout and stderr share a 1 MiB limit. Large report reads are capped at 32 MiB. Narrow the scope if evidence grows too large.
- **Privacy.** Reports can include paths, criteria, inputs, observed values and test names. Secret detection is best effort. Use synthetic data, keep `.missedcase/` private and inspect all exported reports, CI artifacts and screenshots before sharing. External agents and package installers have their own data policies.

If a repeat times out or cannot run, the case is inconclusive even when another repeat completed. Only conflicting completed observations establish same-input instability. Check [exit codes](cli.md#interpret-the-exit-code), `budget.pending`, skipped files and per-case reasons before drawing conclusions. A green check applies to the selected evidence only.
