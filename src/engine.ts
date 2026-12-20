import { baseline } from "./baseline.js";
import { Budget, type Limits, limitsFor, type Profile } from "./budget.js";
import type { Config } from "./config.js";
import { explore } from "./exploration.js";
import { type Pair, snapshots } from "./git.js";
import { recall } from "./memory.js";
import { mutations } from "./mutation/run.js";
import { environment, identity, type Report, reportSchema, settingsSchema } from "./report.js";
import { reviewPlan } from "./review.js";
import { digest } from "./safety.js";
import { Session } from "./session.js";
import { verifyCase } from "./verify.js";

export interface Options {
  head?: string | undefined;
  base?: string | undefined;
  worktree?: boolean | undefined;
  profile?: Profile | undefined;
  diff?: boolean | undefined;
  limits?: Partial<Limits> | undefined;
  strategy?: "generic" | "history" | undefined;
  minScore?: number | undefined;
  seed?: number | undefined;
}

export async function check(
  root: string,
  config: Config,
  options: Options = {},
  saved?: Report,
  frozen?: Pair,
): Promise<Report> {
  const profile = options.profile ?? config.profile;
  const settings = settingsSchema.parse({
    profile,
    diff: options.diff ?? false,
    strategy: options.strategy ?? config.strategy,
    seed: options.seed ?? config.seed,
    clock: config.clock ?? null,
    minScore: options.minScore ?? config.minScore ?? null,
    limits: limitsFor(profile, { ...config.limits, ...options.limits }),
  });
  const budget = new Budget(settings.limits);
  if (!config.cases.length && !config.properties.length && !config.suite)
    throw new Error(
      "Nothing selected. Configure cases, properties or a suite before running check.",
    );
  const pair =
    frozen ??
    snapshots(root, {
      base: options.base ?? config.base,
      head: options.head,
      worktree: options.worktree ?? false,
    });
  const review = reviewPlan(root, config, false, pair.head);
  const env = environment(pair, config);
  if (
    saved &&
    (digest(saved.environment) !== digest(env) ||
      digest(saved.settings) !== digest(settings) ||
      digest(saved.review) !== digest(review))
  ) {
    throw new Error(
      "Replay inputs differ. Restore the original configuration, Git files, plan, lockfiles and runtime.",
    );
  }
  const s = new Session(pair, { ...config, seed: settings.seed }, budget);
  const memory = saved?.memory ?? recall(pair, config, review.sourceSha256);
  const preferred = new Set(
    memory.filter((m) => m.status === "prioritized").map((m) => m.criterion),
  );
  const frozenOrder = new Map(saved?.cases.map((c, i) => [c.id, i]));
  if (
    saved &&
    (frozenOrder.size !== config.cases.length || config.cases.some((c) => !frozenOrder.has(c.id)))
  )
    throw new Error("Saved case IDs differ. Restore the matching configuration.");
  const order = saved
    ? [...config.cases].sort((a, b) => (frozenOrder.get(a.id) ?? 0) - (frozenOrder.get(b.id) ?? 0))
    : [...config.cases].sort((a, b) => Number(preferred.has(b.id)) - Number(preferred.has(a.id)));
  const cases = [];
  for (const c of order) cases.push(await verifyCase(s, c));
  const original = await baseline(s);
  const properties = await explore(s, profile, saved?.properties);
  const mutation = await mutations(
    s,
    profile,
    settings.diff,
    original,
    cases,
    settings.strategy,
    saved?.mutation,
  );
  const stats = mutation?.summary;
  const unstable =
    !!stats?.flaky ||
    cases.some((c) => c.verdict === "flaky") ||
    original?.status === "flaky" ||
    properties.some((p) => p.verdict === "flaky");
  const failed =
    (settings.minScore !== null && stats?.score != null && stats.score < settings.minScore) ||
    cases.some((c) => c.verdict === "regression" || c.verdict === "persistent-failure") ||
    original?.status === "failed" ||
    properties.some((p) => p.verdict === "violation");
  const incomplete =
    (settings.minScore !== null && stats?.score == null) ||
    !!stats?.invalid ||
    !!stats?.timeouts ||
    unstable ||
    cases.some((c) => c.verdict === "inconclusive" || c.verdict === "difference") ||
    original?.status === "inconclusive" ||
    properties.some((p) => p.verdict === "inconclusive") ||
    (!original && !cases.length && properties.every((p) => p.verdict === "skipped")) ||
    budget.pending.size > 0;
  const evidence: Omit<Report, "id"> = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    environment: env,
    settings,
    review,
    accountability: config.agents ? "local-only" : "unknown",
    status: failed ? "failed" : incomplete ? "incomplete" : "completed",
    exitCode: failed ? 1 : incomplete ? 2 : 0,
    reproducibility: unstable
      ? "unstable"
      : incomplete
        ? "incomplete"
        : pair.worktree
          ? "working-files-required"
          : "captured",
    budget: budget.summary(),
    memory,
    baseline: original,
    mutation,
    cases,
    properties,
    attempts: s.attempts,
    limitations: [
      "A disposable working directory does not sandbox code. Only run trusted projects.",
      "A finite number of repeats cannot prove stability. UTC and a V8 seed do not control external state.",
      "The optional fixed clock affects exported functions only. Test runners control their own clocks.",
      ...(config.dependencies === "local"
        ? [
            "Installed dependencies are shared with the target. Lockfile hashes do not validate installed files.",
          ]
        : []),
      ...(review.frozen
        ? [
            "Review visibility is self-reported. A plan digest verifies content, not prior exposure.",
          ]
        : []),
      ...(config.properties.length
        ? ["Generation can share module state. Counterexamples are repeated in fresh processes."]
        : []),
    ],
  };
  const data = reportSchema.omit({ id: true }).parse(evidence);
  return { id: identity(data), ...data };
}
