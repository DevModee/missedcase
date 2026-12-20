import { z } from "zod";
import { suiteOutcomeSchema } from "../adapters/suite.js";
import { type Baseline, consistent, observeSuite } from "../baseline.js";
import type { Profile } from "../budget.js";
import { type Config, matches } from "../config.js";
import { type Origin, originSchema, rank } from "../history.js";
import { digest } from "../safety.js";
import type { Session } from "../session.js";
import { type CaseResult, type Result, runAssertion, stable } from "../verify.js";
import { ghost, ghostSchema } from "./coverage.js";
import { search, searchSchema } from "./equivalence.js";
import { type Candidate, candidateSchema, mutate, scan } from "./operators.js";

const resultSchema = z.strictObject({
  candidate: candidateSchema,
  origin: originSchema.nullable(),
  kind: z.literal("synthetic"),
  status: z.enum([
    "detected",
    "survived",
    "flaky",
    "inconclusive",
    "timeout",
    "equivalent-in-domain",
  ]),
  reason: z.string(),
  outcomes: z.array(suiteOutcomeSchema),
  detectedBy: z.string().nullable(),
  witness: z
    .strictObject({ args: z.array(z.json()), original: z.json(), mutated: z.json() })
    .nullable(),
  search: searchSchema.nullable(),
  ghost: ghostSchema.nullable(),
  review: z.boolean(),
});
export type MutationResult = z.infer<typeof resultSchema>;
const count = z.int().nonnegative();
const range = z.strictObject({ start: count, end: count });
const summarySchema = z.strictObject({
  detected: count,
  survived: count,
  review: count,
  excluded: count,
  invalid: count,
  flaky: count,
  timeouts: count,
  additional: count,
  denominator: count,
  score: z.number().nullable(),
  augmentedScore: z.number().nullable(),
});
export const mutationSchema = z.strictObject({
  scope: z.enum(["full", "diff"]),
  scanned: count,
  skipped: z.array(z.string()),
  changes: z.array(
    z.strictObject({ file: z.string(), added: z.array(range), removed: z.array(range) }),
  ),
  candidates: count,
  unexecuted: count,
  results: z.array(resultSchema),
  summary: summarySchema,
  files: z
    .array(
      z.strictObject({
        file: z.string(),
        minScore: z.number().min(0).max(100),
        maxSurvivors: count.nullable(),
        candidates: count,
        detected: count,
        survived: count,
        score: z.number().nullable(),
        status: z.enum(["passed", "failed", "incomplete"]),
      }),
    )
    .optional(),
});
export type MutationReport = z.infer<typeof mutationSchema>;

function summarize(results: MutationResult[]) {
  const count = (status: MutationResult["status"]) =>
    results.filter((m) => m.status === status).length;
  const detected = count("detected"),
    survived = count("survived");
  const additional = results.filter((m) => m.status === "survived" && m.detectedBy).length;
  const denominator = detected + survived;
  const percent = (n: number) => (denominator ? (100 * n) / denominator : null);
  return {
    detected,
    survived,
    review: results.filter((m) => m.review).length,
    excluded: count("equivalent-in-domain"),
    flaky: count("flaky"),
    invalid: count("inconclusive"),
    timeouts: count("timeout"),
    denominator,
    score: percent(detected),
    additional,
    augmentedScore: percent(detected + additional),
  };
}

async function execute(
  s: Session,
  baseline: Baseline,
  cases: CaseResult[],
  c: Candidate,
  origin: Origin | null,
): Promise<MutationResult> {
  const out: MutationResult = {
    candidate: c,
    origin,
    kind: "synthetic",
    status: "inconclusive",
    reason: "The original suite could not be run.",
    outcomes: [],
    detectedBy: null,
    witness: null,
    search: null,
    ghost: null,
    review: false,
  };
  const suite = s.config.suite;
  if (!suite) return out;
  const overlay = mutate(s.pair.head, c);
  const repeats = s.budget.limits.repetitions;
  for (let i = 0; i < repeats; i++) {
    const result = await observeSuite(s, suite, baseline.files, c.id, overlay);
    out.outcomes.push(result);
    if (result.status === "error" || result.status === "timeout") {
      out.reason = result.reason;
      if (result.status === "timeout") out.status = "timeout";
      return out;
    }
    if (
      result.total !== baseline.outcomes[0]?.total ||
      result.skipped !== baseline.outcomes[0].skipped ||
      result.discovery !== baseline.outcomes[0].discovery
    ) {
      out.reason = "The variant changed test discovery. Inspect skips and registration conditions.";
      return out;
    }
  }
  if (!consistent(out.outcomes)) {
    out.status = "flaky";
    out.reason = "Different assertions or statuses across repeats. Review the test environment.";
    return out;
  }
  if (out.outcomes[0]?.status === "failed") {
    out.status = "detected";
    out.reason = "An assertion in the original suite consistently detected the variant.";
    return out;
  }
  out.status = "survived";
  out.reason =
    "The suite passed. No distinguishing input was confirmed. Keep this survivor in the denominator.";
  out.review = true;
  for (const contract of s.config.cases) {
    if (contract.module !== c.file || ("args" in contract && contract.intent === "compare"))
      continue;
    const original = cases.find((x) => x.id === contract.id);
    if (
      !original ||
      original.after.length !== repeats ||
      original.after.some((o) => o.status !== "passed") ||
      !stable(original.after)
    )
      continue;
    if (!s.budget.canRun(`variant assertion ${contract.id}`, repeats)) break;
    const changed: Result[] = [];
    for (let i = 0; i < repeats; i++) {
      const result = await runAssertion(
        s,
        s.pair.head,
        contract,
        false,
        `${c.id}/${contract.id}`,
        overlay,
      );
      changed.push(result);
      if (result.status !== "failed") break;
    }
    if (!stable(changed) || changed.some((x) => x.status === "error" || x.status === "timeout")) {
      s.budget.defer(`unconfirmed variant assertion ${c.id}/${contract.id}`);
      continue;
    }
    if (changed.length !== repeats || changed[0]?.status !== "failed") continue;
    out.detectedBy = contract.id;
    out.review = false;
    out.reason =
      "The original suite passed. The additional assertion consistently detected this synthetic change.";
    if (
      "args" in contract &&
      changed[0].actual !== undefined &&
      original.after[0]?.actual !== undefined
    ) {
      out.witness = {
        args: contract.args,
        original: original.after[0].actual,
        mutated: changed[0].actual,
      };
      out.ghost = await ghost(s, c, baseline.files, overlay, contract, changed[0].actual);
    }
    return out;
  }
  out.search = await search(s, c, overlay);
  if (out.search?.status === "equivalent-in-domain") {
    out.status = "equivalent-in-domain";
    out.review = false;
    out.reason =
      "No output changed over the declared complete finite domain of this export. Widen the domain or change its scope to sample to reopen.";
  } else if (out.search?.status === "different") {
    out.review = false;
    out.witness = out.search.witness;
    out.reason =
      "The suite passed despite a witnessed output difference. Check the contract before adding an expectation.";
  }
  return out;
}

function frozenSelection(candidates: Candidate[], previous: MutationReport) {
  const allowed = new Map(candidates.map((c) => [c.id, c]));
  return previous.results.map((result) => {
    const candidate = allowed.get(result.candidate.id);
    if (!candidate || digest(candidate) !== digest(result.candidate))
      throw new Error(
        "The recorded mutation does not match this source. Restore the pinned checkout and tool version.",
      );
    allowed.delete(candidate.id);
    return { candidate, origin: result.origin };
  });
}

function thresholds(config: Config, scope: ReturnType<typeof scan>) {
  const limits = new Map<
    string,
    { file: string; minScore: number; maxSurvivors: number | null; candidates: number }
  >();
  if (!config.fileThresholds) return limits;
  for (const file of scope.files) {
    const rules = config.fileThresholds.filter((r) => matches(file, [r.pattern]));
    if (!rules.length) continue;
    const caps = rules.flatMap((r) => (r.maxSurvivors === undefined ? [] : [r.maxSurvivors]));
    limits.set(file, {
      file,
      minScore: Math.max(...rules.map((r) => r.minScore)),
      maxSurvivors: caps.length ? Math.min(...caps) : null,
      candidates: 0,
    });
  }
  for (const c of scope.list) {
    const rule = limits.get(c.file);
    if (rule) rule.candidates++;
  }
  return limits;
}

function fileStatus(
  row: { minScore: number; maxSurvivors: number | null; candidates: number },
  summary: ReturnType<typeof summarize>,
) {
  if (row.maxSurvivors !== null && summary.survived > row.maxSurvivors) return "failed";
  if (summary.score === null || summary.denominator + summary.excluded !== row.candidates)
    return "incomplete";
  return summary.score < row.minScore ? "failed" : "passed";
}

export async function mutations(
  s: Session,
  profile: Profile,
  onlyDiff: boolean,
  baseline: Baseline | null,
  cases: CaseResult[],
  strategy: Config["strategy"],
  previous?: MutationReport | null,
  cached?: MutationReport | null,
  reused: string[] = [],
): Promise<MutationReport | null> {
  if (
    !s.config.suite ||
    baseline?.status !== "passed" ||
    profile === "local" ||
    !s.budget.limits.maxMutants
  )
    return null;
  const scope = scan(s.pair, s.config, onlyDiff, () => s.budget.remainingMs <= 0);
  if (scope.partial) s.budget.defer("source scan exceeded its time budget");
  if (scope.skipped.length) s.budget.defer("some sources exceeded size limits or failed to parse");
  const results: MutationResult[] = [];
  const limits = thresholds(s.config, scope);
  const selected = previous ? frozenSelection(scope.list, previous) : rank(s, scope.list, strategy);
  if (!previous && limits.size) {
    // Give each protected file one turn before spending the budget on a second variant.
    const turns = new Map<string, number>();
    const priority = new Map<string, number>();
    for (const { candidate: c } of selected) {
      if (!limits.has(c.file)) continue;
      const turn = turns.get(c.file) ?? 0;
      priority.set(c.id, turn);
      turns.set(c.file, turn + 1);
    }
    selected.sort(
      (a, b) =>
        (priority.get(a.candidate.id) ?? Infinity) - (priority.get(b.candidate.id) ?? Infinity),
    );
  }
  const hits = new Map(cached?.results.map((r) => [r.candidate.id, r]));
  for (const { candidate, origin } of selected) {
    if (results.length >= s.budget.limits.maxMutants) break;
    const hit = hits.get(candidate.id);
    if (
      hit &&
      s.budget.remainingMs > 0 &&
      digest(candidate) === digest(hit.candidate) &&
      hit.outcomes.length === s.budget.limits.repetitions &&
      consistent(hit.outcomes) &&
      ((hit.status === "detected" &&
        hit.outcomes.every((o) => o.status === "failed" && o.failed > 0)) ||
        (hit.status === "survived" &&
          !s.config.cases.length &&
          !hit.search &&
          !hit.detectedBy &&
          hit.outcomes.every((o) => o.status === "passed")))
    ) {
      results.push({ ...hit, candidate, origin });
      reused.push(candidate.id);
      continue;
    }
    if (!s.budget.canRun(candidate.id, s.budget.limits.repetitions)) break;
    s.budget.mutants++;
    results.push(await execute(s, baseline, cases, candidate, origin));
  }
  const unexecuted = scope.list.length - results.length;
  if (unexecuted) s.budget.defer(`${unexecuted} remaining mutation(s)`);
  return {
    scope: onlyDiff ? "diff" : "full",
    changes: scope.changes,
    scanned: scope.scanned,
    skipped: scope.skipped,
    candidates: scope.list.length,
    unexecuted,
    results,
    summary: summarize(results),
    ...(s.config.fileThresholds
      ? {
          files: [...limits.values()].map((row) => {
            const summary = summarize(results.filter((r) => r.candidate.file === row.file));
            const { score, survived, detected } = summary;
            return { ...row, score, survived, detected, status: fileStatus(row, summary) };
          }),
        }
      : {}),
  };
}
