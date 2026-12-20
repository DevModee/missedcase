import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { baselineSchema } from "./baseline.js";
import { limitsSchema, profileSchema } from "./budget.js";
import type { Config } from "./config.js";
import { fileRules } from "./config.js";
import { explorationSchema } from "./exploration.js";
import type { Pair } from "./git.js";
import { recallSchema } from "./memory.js";
import { mutationSchema } from "./mutation/run.js";
import { assertPublicData, digest, inside, readJson, saveLocal } from "./safety.js";
import { attemptSchema } from "./session.js";
import { caseResultSchema } from "./verify.js";

export const version: string = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
export const reportFile = "missedcase-report.json";
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const commit = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const count = z.int().nonnegative();
export const runId = z.string().regex(/^MC-[A-F0-9]{20}$/);
export const settingsSchema = z.strictObject({
  scan: z
    .strictObject({ added: z.int().min(0).max(100), notes: z.array(z.string()).max(101) })
    .optional(),
  diff: z.boolean(),
  profile: profileSchema,
  strategy: z.enum(["history", "generic"]),
  seed: z.int().positive(),
  clock: z.string().nullable(),
  fileThresholds: fileRules.optional(),
  minScore: z.number().min(0).max(100).nullable(),
  limits: limitsSchema,
});
export type Settings = z.infer<typeof settingsSchema>;
const treeSchema = z.strictObject({
  revision: commit,
  tree: sha,
  locks: z.record(z.string(), sha),
  omitted: count,
});
const environmentSchema = z.strictObject({
  tool: z.string(),
  node: z.string(),
  platform: z.string(),
  arch: z.string(),
  vitest: z.string().nullable(),
  jest: z.string().nullable().optional(),
  git: z.strictObject({ worktree: z.boolean(), base: treeSchema.nullable(), head: treeSchema }),
  configSha256: sha,
});
const reviewEvidence = z.strictObject({
  isolation: z.enum(["unknown", "contract-only", "shared"]),
  seen: z.array(z.string()),
  source: z.string().nullable(),
  sourceSha256: sha.nullable(),
  planSha256: sha.nullable(),
  frozen: z.boolean(),
});
const consumption = z.strictObject({
  reused: z.array(z.string()).optional(),
  limits: limitsSchema,
  processes: count,
  iterations: count,
  mutants: count,
  durationMs: count,
  controllerPeakKiB: count,
  workerPeakKiB: count.nullable(),
  modelCalls: count,
  tokens: count,
  partial: z.boolean(),
  pending: z.array(z.string()),
});
export const reportSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: runId,
  createdAt: z.iso.datetime(),
  environment: environmentSchema,
  settings: settingsSchema,
  review: reviewEvidence,
  status: z.enum(["completed", "failed", "incomplete"]),
  exitCode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  reproducibility: z.enum(["captured", "working-files-required", "incomplete", "unstable"]),
  accountability: z.enum(["unknown", "local-only"]),
  budget: consumption,
  memory: z.array(recallSchema),
  baseline: baselineSchema.nullable(),
  mutation: mutationSchema.nullable(),
  cases: z.array(caseResultSchema),
  properties: z.array(explorationSchema),
  attempts: z.array(attemptSchema),
  limitations: z.array(z.string()),
});
export type Report = z.infer<typeof reportSchema>;

export function classify({
  settings,
  mutation,
  cases,
  properties,
  baseline: original,
  budget,
  environment,
}: Pick<
  Report,
  "settings" | "mutation" | "cases" | "properties" | "baseline" | "budget" | "environment"
>): Pick<Report, "status" | "exitCode" | "reproducibility"> {
  const stats = mutation?.summary;
  const unstable =
    !!stats?.flaky ||
    cases.some((c) => c.verdict === "flaky") ||
    original?.status === "flaky" ||
    properties.some((p) => p.verdict === "flaky");
  const failed =
    mutation?.files?.some((f) => f.status === "failed") ||
    (settings.minScore !== null && stats?.score != null && stats.score < settings.minScore) ||
    cases.some((c) => c.verdict === "regression" || c.verdict === "persistent-failure") ||
    original?.status === "failed" ||
    properties.some((p) => p.verdict === "violation");
  const incomplete =
    (settings.fileThresholds !== undefined &&
      (!mutation?.files || mutation.files.some((f) => f.status === "incomplete"))) ||
    (settings.minScore !== null && stats?.score == null) ||
    !!stats?.invalid ||
    !!stats?.timeouts ||
    unstable ||
    cases.some((c) => c.verdict === "inconclusive" || c.verdict === "difference") ||
    original?.status === "inconclusive" ||
    properties.some((p) => p.verdict === "inconclusive") ||
    (!original && !cases.length && properties.every((p) => p.verdict === "skipped")) ||
    budget.pending.length > 0;
  return {
    status: failed ? "failed" : incomplete ? "incomplete" : "completed",
    exitCode: failed ? 1 : incomplete ? 2 : 0,
    reproducibility: unstable
      ? "unstable"
      : incomplete
        ? "incomplete"
        : environment.git.worktree
          ? "working-files-required"
          : "captured",
  };
}

function consistent(report: Report) {
  const result = classify(report);
  return (
    report.status === result.status &&
    report.exitCode === result.exitCode &&
    report.reproducibility === result.reproducibility &&
    report.budget.partial === report.budget.pending.length > 0 &&
    (!report.mutation?.unexecuted || report.budget.partial) &&
    digest(report.settings.limits) === digest(report.budget.limits)
  );
}

export function environment(pair: Pair, config: Config): Report["environment"] {
  function runnerVersion(name: "vitest" | "jest") {
    if (
      config.suite?.runner !== name &&
      !config.cases.some((c) => "runner" in c && c.runner === name)
    )
      return;
    const file = `node_modules/${name}/package.json`;
    if (!existsSync(inside(pair.root, file))) return null;
    return (
      z.object({ version: z.string().max(64) }).safeParse(readJson(pair.root, file)).data
        ?.version ?? null
    );
  }
  const jest = runnerVersion("jest");
  function details(s: Pair["head"]) {
    return { revision: s.revision, tree: s.tree, locks: s.locks, omitted: s.omitted };
  }
  return {
    tool: version,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    vitest: runnerVersion("vitest") ?? null,
    ...(jest !== undefined ? { jest } : {}),
    git: {
      worktree: pair.worktree,
      base: pair.base ? details(pair.base) : null,
      head: details(pair.head),
    },
    configSha256: digest(config),
  };
}

/** Stable inputs and observations, excluding machine cost, transient paths and wall-clock time. */
export function identity(r: Omit<Report, "id">): string {
  const { environment, settings, review, baseline, cases, properties, mutation } = r;
  return `MC-${digest({ environment, settings, review, baseline, cases, properties, mutation }).slice(0, 20).toUpperCase()}`;
}

export function persist(root: string, report: Report, config: Config) {
  const validated = reportSchema.parse(report);
  assertPublicData(validated);
  if (!consistent(validated) || identity(validated) !== report.id)
    throw new Error("Evidence identity changed. Run the check again.");
  if (config.agents?.consent) saveLocal(root, `agents/${report.id}.json`, config.agents);
  saveLocal(root, `runs/${report.id}/${reportFile}`, validated);
  saveLocal(root, reportFile, validated);
}

export function readReport(root: string, id?: string): Report {
  if (id !== undefined && !runId.safeParse(id).success)
    throw new Error("Invalid run ID. Copy the full MC- identifier from a prior check.");
  const path = id ? `.missedcase/runs/${id}/${reportFile}` : `.missedcase/${reportFile}`;
  if (!existsSync(inside(root, path)))
    throw new Error(
      "No saved run found. Run missedcase check here first or restore the matching local artifacts.",
    );
  const result = reportSchema.safeParse(readJson(root, path, 32 * 1024 * 1024));
  if (
    !result.success ||
    !consistent(result.data) ||
    identity(result.data) !== result.data.id ||
    (id && id !== result.data.id)
  )
    throw new Error(
      "Report data or fingerprint changed. Restore the original evidence or repeat the check.",
    );
  assertPublicData(result.data);
  return result.data;
}
