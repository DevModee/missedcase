# Security policy

MissedCase is designed for **trusted repositories**. Only the latest stable release receives fixes. Report a suspected security issue through [private vulnerability reporting](https://github.com/DevModee/missedcase/security/advisories/new). Include the version, platform and a minimal synthetic example. Avoid public issues for sensitive reports. Never send credentials, real customer inputs or raw reports.

## Execution boundary

- Review project code, test runners, configs and dependencies before use. Temporary copies protect ordinary edits. They share your account's privileges. Test runners may load plugins, spawn children, use the network or write outside a copy.
- Pure export workers use Node permissions and a reduced environment. Node releases differ in network restrictions. For sensitive work, disable network access at the host and use a disposable runner without credentials. A process timeout is a resource limit.
- Prefer `"dependencies": "none"` for self-contained exports. Local mode for dependencies links the checkout's installed packages into copies. The CLI never installs a historical dependency graph.
- Use `pull_request` with read-only permissions, no persisted credentials, secrets or privileged caches. Never run a fork's code through a privileged `pull_request_target` job.
- Treat reports as untrusted data. Inspect the local checkout and configuration before replay. Omit personal information from criteria, values, test names and captures. Best-effort checks can miss private information.
- Keep `.missedcase/` private. CI summaries and artifacts can be visible to others. Review the selected data before enabling uploads. Remove local evidence and expired hosted artifacts separately.
