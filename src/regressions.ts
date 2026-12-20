import { baseline } from "./baseline.js";
import { Budget, limitsFor } from "./budget.js";
import type { Config } from "./config.js";
import { type Snapshot, snapshots } from "./git.js";
import { mutations } from "./mutation/run.js";
import { digest } from "./safety.js";
import { Session } from "./session.js";

async function measure(root: string, config: Config, snapshot: Snapshot) {
  const budget = new Budget(limitsFor(config.profile, config.limits));
  // Each suite runs on its own revision. Never transplant HEAD tests into the reference.
  const session = new Session(
    { root, base: snapshot, head: snapshot, worktree: false },
    config,
    budget,
  );
  const original = await baseline(session);
  const data = await mutations(session, config.profile, false, original, [], "generic");
  return {
    revision: snapshot.revision,
    tree: snapshot.tree,
    suite: original?.status ?? "missing",
    reason: original?.reason ?? "Configure a suite.",
    testSha256: original?.testSha256,
    budget: budget.summary(),
    candidates: data?.candidates ?? 0,
    variants:
      data?.results.map(({ candidate: c, status }) => ({
        id: c.id,
        file: c.file,
        line: c.line,
        column: c.column,
        from: c.from,
        to: c.to,
        status,
      })) ?? [],
  };
}

export async function regressions(root: string, config: Config, base: string) {
  if (!base) throw new Error("Choose a trusted reference with --base main.");
  if (!config.suite) throw new Error("Configure a baseline suite before comparing detection.");
  const pair = snapshots(root, { base, worktree: false });
  if (!pair.base) throw new Error("Fetch the comparison revision and its history.");
  if (config.dependencies === "local" && digest(pair.base.locks) !== digest(pair.head.locks)) {
    throw new Error("Lockfiles differ. Align dependencies before comparing suites.");
  }
  // Measure the baseline alone. Extra cases, domain exclusions and absolute gates are independent.
  const settings = { ...config, domains: [] };
  const before = await measure(root, settings, pair.base);
  const after = await measure(root, settings, pair.head);
  const previous = new Map(before.variants.map((v) => [v.id, v]));
  const current = new Set(after.variants.map((v) => v.id));
  if (previous.size !== before.variants.length || current.size !== after.variants.length)
    throw new Error("Ambiguous mutation identities. Narrow the selected sources.");
  const losses: typeof after.variants = [];
  let compared = 0,
    existing = 0,
    gained = 0;
  for (const item of after.variants) {
    const prior = previous.get(item.id);
    if (
      !prior ||
      ![prior.status, item.status].every((status) => status === "detected" || status === "survived")
    )
      continue;
    compared++;
    if (item.status === "survived") {
      if (prior.status === "detected") losses.push(item);
      else existing++;
    } else if (prior.status === "survived") gained++;
  }
  const incomplete =
    !compared ||
    [before, after].some(
      (side) => side.suite !== "passed" || side.budget.partial || side.candidates !== compared,
    );
  return {
    schemaVersion: 1,
    configSha256: digest(config),
    before,
    after,
    compared,
    existing,
    gained,
    losses,
    incomplete,
    exitCode: losses.length ? 1 : incomplete ? 2 : 0,
    reason: losses.length
      ? "Previously detected variants survived. Review the changed tests and dependencies."
      : incomplete
        ? "Insufficient matching evidence. Check the baselines, selected files and budgets."
        : "No matched variant lost detection.",
  };
}
