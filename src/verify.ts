import { z } from "zod";
import {
  agrees,
  type Contract,
  decide,
  type Json,
  normalized,
  type Observation,
  statusSchema,
  verdictSchema,
} from "./contracts.js";
import type { Snapshot } from "./git.js";
import type { Overlay } from "./isolation.js";
import { digest, hash } from "./safety.js";
import type { Session } from "./session.js";

const observationSchema = z.strictObject({
  status: statusSchema,
  reason: z.string(),
  actual: z.json().optional(),
  failure: z.string().nullable(),
});
export type Result = z.infer<typeof observationSchema>;
export const caseResultSchema = z.strictObject({
  id: z.string(),
  module: z.string(),
  criterion: z.string().nullable(),
  testSha256: z.string(),
  criterionSha256: z.string(),
  test: z.string(),
  assertion: z.string(),
  input: z.array(z.json()).nullable(),
  expected: z.json().optional(),
  mode: z.enum(["revisions", "implementations", "working", "synthetic"]),
  before: z.array(observationSchema),
  after: z.array(observationSchema),
  controls: z.strictObject({
    before: z.array(observationSchema),
    after: z.array(observationSchema),
  }),
  verdict: verdictSchema,
  reason: z.string(),
});
export type CaseResult = z.infer<typeof caseResultSchema>;

export function testHash(c: Contract, head: Snapshot): string {
  if ("test" in c) return hash(head.files.get(c.test) ?? "");
  return digest(c);
}

export function stable(results: Result[]): boolean {
  return new Set(results.map((r) => digest([r.status, r.actual, r.failure]))).size <= 1;
}
const missing: Result = {
  status: "missing",
  reason: "Missing file or export. Check the module path in both revisions.",
  failure: null,
};
const timeout: Result = {
  status: "timeout",
  reason: "Budget exhausted. Reduce the scope or increase limits.",
  failure: null,
};

export async function runAssertion(
  s: Session,
  snap: Snapshot,
  c: Contract,
  control: boolean,
  phase: string,
  overlay: Overlay = new Map(),
  reference = false,
): Promise<Result> {
  const target = reference && "reference" in c && c.reference ? c.reference : c;
  if (!snap.files.has(target.module)) return missing;
  if (!s.budget.canRun(phase)) return timeout;
  if ("test" in c) {
    const { test, assertion } = control ? c.control : c;
    const bytes = s.pair.head.files.get(test);
    if (!bytes) return missing;
    const overrides = new Map(overlay);
    overrides.set(test, bytes);
    const outcome = await s.suite(snap, c.runner, [test], phase, overrides, assertion);
    return {
      status: outcome.status,
      reason: outcome.reason,
      failure: outcome.failed ? digest(outcome.failedTests) : null,
    };
  }
  if (!("export" in target)) return missing;
  const call = control ? c.control : c;
  const reply = await s.observe(
    snap,
    [{ module: target.module, export: target.export, args: call.args, observe: c.observe }],
    phase,
    overlay,
  );
  if (reply.kind === "timeout" || reply.kind === "error")
    return { status: reply.kind, reason: reply.reason, failure: null };
  if (reply.kind !== "observe" || reply.values[0] === undefined) return missing;
  const actual: Json = normalized(reply.values[0], c.ignoreFields);
  const pass = call.expected === undefined || agrees(actual, call.expected, c.ignoreFields);
  return {
    status: pass ? "passed" : "failed",
    actual,
    reason:
      call.expected === undefined
        ? "Output observed."
        : pass
          ? "Output matches."
          : "Output differs from the expected result.",
    failure: pass ? null : c.id,
  };
}

function first(results: Result[]): Observation {
  return results[0]?.status ?? "missing";
}
function incompleteAttempt(results: Result[]) {
  return results.find((r) => r.status !== "passed" && r.status !== "failed");
}
export async function verifyCase(s: Session, c: Contract): Promise<CaseResult> {
  const { head, base, worktree } = s.pair;
  const reference = "reference" in c && !!c.reference;
  const before = reference ? head : base;
  const named = "test" in c;
  const out: CaseResult = {
    id: c.id,
    module: c.module,
    criterion: c.criterion ?? null,
    criterionSha256: digest([c.id, c.criterion]),
    testSha256: testHash(c, head),
    test: named ? c.test : c.observe ? `<observe ${c.observe}>` : "<export equality>",
    assertion: named ? c.assertion : c.id,
    input: named ? null : c.args,
    ...(!named && c.expected !== undefined ? { expected: c.expected } : {}),
    mode: reference ? "implementations" : worktree ? "working" : before ? "revisions" : "synthetic",
    before: [],
    after: [],
    controls: { before: [], after: [] },
    verdict: "inconclusive",
    reason: "",
  };
  const repeats = s.budget.limits.repetitions;
  const available = before?.files.has(c.module) || reference;
  const sides =
    available && before
      ? ([
          ["before", before],
          ["after", head],
        ] as const)
      : ([["after", head]] as const);
  if (
    s.config.dependencies === "local" &&
    before &&
    available &&
    digest(before.locks) !== digest(head.locks)
  ) {
    out.reason =
      "Lockfiles differ. Use independent dependency-free exports or align the installed dependency graph.";
    return out;
  }
  if (!available && !named && c.intent === "compare") {
    out.reason =
      "No reference is available. Choose a base containing the module or supply a reference export.";
    return out;
  }
  if (!available) out.mode = "synthetic";
  for (const [side, snap] of sides) {
    const results = out.controls[side];
    for (let i = 0; i < repeats; i++) {
      const phase = `${c.id}/${side}/control`;
      if (!s.budget.canRun(phase)) break;
      results.push(
        await runAssertion(s, snap, c, true, phase, new Map(), reference && side === "before"),
      );
    }
    const interrupted = incompleteAttempt(results);
    if (interrupted) {
      out.reason = `Incomplete ${side} control. ${interrupted.reason}`;
      return out;
    }
    if (!stable(results)) {
      out.verdict = "flaky";
      out.reason = `Unstable ${side} control. Inspect the repeated runs.`;
      return out;
    }
    if (results.length !== repeats) {
      out.reason = `The ${side} control ran ${results.length} of ${repeats} times. ${timeout.reason}`;
      return out;
    }
    if (first(results) !== "passed") {
      out.reason = `The ${side} control did not pass consistently. ${results[0]?.reason ?? timeout.reason}`;
      return out;
    }
  }
  for (const [side, snap] of sides) {
    for (let i = 0; i < repeats; i++) {
      const phase = `${c.id}/${side}/assertion`;
      if (!s.budget.canRun(phase)) break;
      out[side].push(
        await runAssertion(s, snap, c, false, phase, new Map(), reference && side === "before"),
      );
    }
    if (out[side].length !== repeats) {
      out.reason = timeout.reason;
      return out;
    }
  }
  for (const [side] of sides) {
    const interrupted = incompleteAttempt(out[side]);
    if (interrupted) {
      out.reason = `Incomplete ${side} assertion. ${interrupted.reason}`;
      return out;
    }
  }
  const a = out.before[0],
    b = out.after[0];
  const same =
    a?.actual !== undefined && b?.actual !== undefined && !named
      ? agrees(a.actual, b.actual, c.ignoreFields)
      : a?.status === b?.status;
  if (!available && stable(out.after) && b?.status === "passed") {
    out.verdict = "candidate-only";
    out.reason =
      "No compatible base module. Only a controlled mutation can establish synthetic sensitivity.";
    return out;
  }
  out.verdict = decide(
    first(out.before),
    first(out.after),
    named ? "verify" : c.intent,
    same,
    !stable(out.before) || !stable(out.after),
  );
  if (reference && out.verdict === "verified-fix") out.verdict = "difference";
  out.reason = (
    {
      "verified-fix": "The same assertion failed before and passed after the change.",
      regression: "The candidate violates an expectation the reference satisfied.",
      "persistent-failure":
        "Both observations violate the criterion. Check the requirement and test.",
      "passed-both": "Both versions satisfied the same expectation.",
      difference: "Outputs differ. Review the reference and intended behavior.",
      "intentional-change": "The candidate satisfies an explicitly changed expectation.",
      same: "The normalized outputs agree on this input.",
      flaky: "Repeated observations of the same input disagree.",
      inconclusive:
        a?.status === "error" || a?.status === "timeout"
          ? a.reason
          : (b?.reason ?? "Check both environments."),
      "candidate-only": "Only the candidate was observed.",
    } as const
  )[out.verdict];
  return out;
}
