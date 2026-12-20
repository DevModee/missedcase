import type { Config } from "./config.js";
import { check } from "./engine.js";
import { commonBase, revision } from "./git.js";
import { type Report, readReport } from "./report.js";
import { digest, saveLocal } from "./safety.js";

export async function replay(root: string, config: Config, id: string): Promise<Report> {
  // Parse the local report strictly as data. Commands and paths in attempt logs are inert.
  const saved = readReport(root, id);
  if (digest(config) !== saved.environment.configSha256)
    throw new Error(
      "Configuration fingerprint changed. Restore the exact project configuration and select it with --config.",
    );
  const { base, head, worktree } = saved.environment.git;
  const current = revision(root, "HEAD");
  if (
    (worktree && current !== head.revision) ||
    commonBase(root, current, head.revision) !== head.revision
  )
    throw new Error(
      "Saved revision is outside the current history. Switch to the recorded trusted branch first.",
    );
  const { diff, profile, limits, strategy, minScore, seed } = saved.settings;
  const report = await check(
    root,
    config,
    {
      head: worktree ? undefined : head.revision,
      scan: saved.settings.scan,
      base: base?.revision,
      worktree,
      diff,
      profile,
      limits,
      strategy,
      minScore: minScore ?? undefined,
      seed,
    },
    saved,
  );
  const same = report.id === saved.id && report.exitCode === saved.exitCode;
  saveLocal(root, `runs/${id}/replay.json`, { matched: same, report });
  if (!same)
    throw new Error(
      "Replay diverged. Inspect the saved replay.json and compare the repeated assertions.",
    );
  return report;
}
