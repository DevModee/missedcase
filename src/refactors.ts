import { isDeepStrictEqual } from "node:util";
import { type Baseline, baseline, consistent, observeSuite } from "./baseline.js";
import { Budget, limitsFor } from "./budget.js";
import type { Config } from "./config.js";
import type { Direct, Json } from "./contracts.js";
import type { Options } from "./engine.js";
import { type Pair, snapshots } from "./git.js";
import type { Overlay } from "./isolation.js";
import { diff, sourceFile } from "./mutation/diff.js";
import { type Edit, edits } from "./refactor-edits.js";
import { digest, hash } from "./safety.js";
import { Session } from "./session.js";

type Status = "stable" | "review" | "output-changed" | "inconclusive";
type Sample = { name: string; args: Json[]; expected?: Json };
type Observation = {
  status: Status;
  reason: string;
  failures?: string[];
  testFile?: string;
  sample?: number;
  difference?: { name: string; args: Json[]; before: Json; after: Json };
};

function samples(config: Config, cases: Direct[]) {
  const data = new Map<string, Sample>();
  for (const c of cases) {
    for (const { args, expected } of [c, c.control]) {
      const key = digest([c.export, args]);
      const old = data.get(key);
      if (old?.expected !== undefined && !isDeepStrictEqual(old.expected, expected))
        throw new Error("Conflicting refactor expectations. Review the case and control.");
      if (expected !== undefined) data.set(key, { name: c.export, args, expected });
    }
  }
  for (const c of cases) {
    const domain = config.domains.find((d) => d.case === c.id);
    for (const args of domain?.inputs ?? []) {
      const key = digest([c.export, args]);
      if (!data.has(key)) data.set(key, { name: c.export, args });
    }
  }
  return [...data.values()];
}

async function observe(s: Session, file: string, inputs: Sample[], overlay: Overlay) {
  const values: Json[] = [];
  for (const input of inputs) {
    for (let i = 0; i < s.budget.limits.repetitions; i++) {
      const result = await s.observe(
        s.pair.head,
        [{ module: file, export: input.name, args: input.args }],
        "refactor-output",
        overlay,
      );
      if (result.kind !== "observe" || result.values[0] === undefined) return;
      if (i === 0) values.push(result.values[0]);
      else if (!isDeepStrictEqual(values.at(-1), result.values[0])) return;
    }
  }
  return values;
}

async function repeat(s: Session, files: string[], overlay: Overlay) {
  const suite = s.config.suite;
  if (!suite) return;
  const outcomes = [];
  for (let i = 0; i < s.budget.limits.repetitions; i++) {
    const item = await observeSuite(s, suite, files, "refactor-suite", overlay);
    if (item.status !== "passed" && item.status !== "failed") return;
    outcomes.push(item);
  }
  return consistent(outcomes) ? outcomes[0] : undefined;
}

async function compare(
  s: Session,
  original: Baseline,
  file: string,
  inputs: Sample[],
  before: Json[],
  overlay: Overlay,
): Promise<Observation> {
  const after = await observe(s, file, inputs, overlay);
  if (!after)
    return {
      status: "inconclusive",
      reason: "The replacement output was unavailable or unstable.",
    };
  const sample = before.findIndex((value, i) => !isDeepStrictEqual(value, after[i]));
  const input = inputs[sample],
    left = before[sample],
    right = after[sample];
  if (input && left !== undefined && right !== undefined)
    return {
      status: "output-changed",
      reason: "A sampled result changed. Inspect the behavior before judging the tests.",
      sample,
      difference: { name: input.name, args: input.args, before: left, after: right },
    };
  const outcome = await repeat(s, original.files, overlay);
  if (!outcome?.discovery || outcome.discovery !== original.outcomes[0]?.discovery)
    return {
      status: "inconclusive",
      reason: "Check test discovery, runner errors and repeat stability.",
    };
  if (outcome.status === "passed")
    return { status: "stable", reason: "The suite passed on this edit." };
  // An A/B/A check reduces false alarms from a suite that started failing mid-run.
  const restored = await repeat(s, original.files, new Map());
  if (restored?.status !== "passed" || restored.discovery !== outcome.discovery)
    return {
      status: "inconclusive",
      reason: "The unmodified suite did not pass the final control.",
    };
  let testFile = original.files.length === 1 ? original.files[0] : undefined;
  if (!testFile) {
    for (const path of original.files) {
      if (!s.budget.canRun("isolate failing test file", 2 * s.budget.limits.repetitions)) break;
      const isolated = await repeat(s, [path], overlay);
      if (
        isolated?.status !== "failed" ||
        !isolated.failedTests.some((id) => outcome.failedTests.includes(id))
      )
        continue;
      const control = await repeat(s, [path], new Map());
      if (control?.status === "passed" && isolated.discovery === control.discovery) {
        testFile = path;
        break;
      }
    }
  }
  return {
    status: "review",
    reason:
      "Repeated assertion failure with unchanged sampled outputs. Check for untested effects or implementation-specific expectations.",
    failures: outcome.failedTests,
    ...(testFile ? { testFile } : {}),
  };
}

export function refactorCases(config: Config) {
  return config.cases.filter(
    (c): c is Direct =>
      "args" in c &&
      c.intent === "verify" &&
      !c.observe &&
      !c.reference &&
      !c.ignoreFields.length &&
      sourceFile(c.module, config),
  );
}
export async function refactors(
  root: string,
  config: Config,
  options: Options = {},
  frozen?: Pair,
) {
  if (!config.suite || config.suite.runner === "probe")
    throw new Error("Configure a node, vitest or jest suite to check refactor sensitivity.");
  const direct = refactorCases(config);
  if (!direct.length)
    throw new Error(
      "Select a source module with a direct verification case and control. See docs/refactors.md.",
    );
  const limits = limitsFor(options.profile ?? config.profile, {
    ...config.limits,
    ...options.limits,
  });
  if (!limits.maxMutants)
    throw new Error("Enable at least one edit and choose a non-local profile.");
  const pair =
    frozen ??
    snapshots(root, {
      base: options.base,
      head: options.head,
      worktree: options.worktree ?? false,
    });
  const revisionMode = options.base !== undefined && !options.diff;
  const prior = revisionMode ? pair.base : pair.head;
  if (!prior) throw new Error("Fetch the specified base and its history.");
  if (config.dependencies === "local" && digest(prior.locks) !== digest(pair.head.locks))
    throw new Error("Align lockfiles before comparing revisions.");
  const s = new Session({ ...pair, head: prior }, config, new Budget(limits));
  const changed = options.diff
    ? new Map(diff(pair, config).map((change) => [change.file, change.added]))
    : undefined;
  const original = await baseline(s);
  const rows = [];
  const skipped: string[] = [];
  const empty = new Map<string, string>();
  if (original?.status === "passed") {
    outer: for (const file of new Set(direct.map((c) => c.module))) {
      if (changed && !changed.get(file)?.length) continue;
      const source = prior.files.get(file)?.toString();
      const current = pair.head.files.get(file)?.toString();
      if (
        !source ||
        !current ||
        source.length > 2097152 ||
        current.length > 2097152 ||
        source.includes("\uFFFD") ||
        current.includes("\uFFFD")
      ) {
        skipped.push(file);
        continue;
      }
      const cases = direct.filter((c) => c.module === file);
      const targets = new Set(cases.map((c) => c.export));
      const candidates: Edit[] = revisionMode
        ? source === current
          ? []
          : [
              {
                kind: "revision",
                target: null,
                line: null,
                endLine: null,
                start: 0,
                end: source.length,
                replacement: current,
              },
            ]
        : edits(file, source, targets).filter(
            (edit) =>
              !changed ||
              changed
                .get(file)
                ?.some(
                  (range) =>
                    edit.line !== null &&
                    edit.endLine !== null &&
                    range.start <= edit.endLine &&
                    range.end >= edit.line,
                ),
          );
      if (!candidates.length) {
        if (!revisionMode) skipped.push(file);
        continue;
      }
      const inputs = samples(config, cases);
      if (
        [...targets].some(
          (t) => inputs.filter((x) => x.name === t && x.expected !== undefined).length < 2,
        )
      ) {
        skipped.push(file);
        continue;
      }
      if (rows.length >= limits.maxMutants) {
        s.budget.defer("remaining refactors");
        break;
      }
      const before = await observe(s, file, inputs, empty);
      if (
        !before ||
        inputs.some((x, i) => x.expected !== undefined && !isDeepStrictEqual(x.expected, before[i]))
      ) {
        skipped.push(file);
        continue;
      }
      for (const edit of candidates) {
        if (rows.length >= limits.maxMutants || !s.budget.canRun("refactor variant")) {
          s.budget.defer("remaining refactors");
          break outer;
        }
        s.budget.mutants++;
        const updated = source.slice(0, edit.start) + edit.replacement + source.slice(edit.end);
        const observation = await compare(
          s,
          original,
          file,
          inputs,
          before,
          new Map([[file, updated]]),
        );
        rows.push({
          file,
          kind: edit.kind,
          target: edit.target,
          line: edit.line,
          sourceSha256: hash(source),
          editSha256: hash(updated),
          samples: inputs.length,
          observedSha256: digest([inputs, before]),
          ...observation,
        });
      }
    }
  }
  const budget = s.budget.summary();
  const incomplete =
    original?.status !== "passed" ||
    budget.partial ||
    !!skipped.length ||
    !rows.length ||
    rows.some((r) => r.status === "inconclusive" || r.status === "output-changed");
  const findings = rows.filter((r) => r.status === "review").length;
  return {
    schemaVersion: 1,
    mode: revisionMode ? "single-module-revision" : changed ? "generated-diff" : "generated",
    base: pair.base?.revision ?? null,
    candidateTree: pair.head.tree,
    revision: prior.revision,
    head: pair.head.revision,
    worktree: pair.worktree,
    tree: prior.tree,
    configSha256: digest(config),
    baseline: original?.status,
    baselineReason: original?.reason,
    testSha256: original?.testSha256,
    rows,
    skipped,
    findings,
    incomplete,
    budget,
    exitCode: incomplete ? 2 : findings ? 1 : 0,
    limitation:
      "Matching samples do not establish equivalence. Review side effects, interactions and untested inputs.",
  };
}
