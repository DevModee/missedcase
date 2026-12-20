import { z } from "zod";
import { type SuiteOutcome, suiteOutcomeSchema } from "./adapters/suite.js";
import { matches, type Suite } from "./config.js";
import { agrees } from "./contracts.js";
import type { Overlay } from "./isolation.js";
import { digest, hash } from "./safety.js";
import type { Session } from "./session.js";

export const baselineSchema = z.strictObject({
  runner: z.enum(["node", "vitest", "jest", "probe"]),
  files: z.array(z.string()),
  testSha256: z.string(),
  outcomes: z.array(suiteOutcomeSchema),
  status: z.enum(["passed", "failed", "flaky", "inconclusive"]),
  reason: z.string(),
});
export type Baseline = z.infer<typeof baselineSchema>;

export function suiteFiles(s: Session, suite: Suite): string[] {
  if (suite.runner === "probe") return [];
  return Array.from(s.pair.head.files.keys())
    .filter((f) => matches(f, suite.files))
    .sort();
}

export async function observeSuite(
  s: Session,
  suite: Suite,
  files: string[],
  phase: string,
  overlay?: Overlay,
  inspect?: (cwd: string, dir: string) => void,
): Promise<SuiteOutcome> {
  if (suite.runner !== "probe")
    return s.suite(s.pair.head, suite.runner, files, phase, overlay, undefined, inspect);
  const reply = await s.observe(
    s.pair.head,
    suite.tests.map(({ module, export: name, args }) => ({ module, export: name, args })),
    phase,
    overlay,
  );
  if (reply.kind !== "observe")
    return {
      status: reply.kind === "timeout" ? "timeout" : "error",
      reason: "reason" in reply ? reply.reason : "Missing probe result. Check the export.",
      total: 0,
      failed: 0,
      passed: 0,
      skipped: 0,
      failedTests: [],
      discovery: null,
    };
  const failedTests = suite.tests
    .filter((c, i) => {
      const actual = reply.values[i];
      return actual === undefined || !agrees(actual, c.expected);
    })
    .map((c) => hash(c.id));
  return {
    status: failedTests.length ? "failed" : "passed",
    reason: failedTests.length
      ? "A probe output differed from its expectation. Check the failing input."
      : "All explicit probe outputs matched.",
    total: suite.tests.length,
    discovery: digest(suite.tests.map((c) => c.id)),
    passed: suite.tests.length - failedTests.length,
    failed: failedTests.length,
    failedTests,
    skipped: 0,
  };
}

export function consistent(results: SuiteOutcome[]) {
  return (
    new Set(
      results.map((r) =>
        digest([r.status, r.passed, r.skipped, r.total, r.discovery, [...r.failedTests].sort()]),
      ),
    ).size < 2
  );
}

export async function baseline(s: Session, unchangedOnly = false): Promise<Baseline | null> {
  const suite = s.config.suite;
  if (!suite) return null;
  const files = suiteFiles(s, suite).filter(
    (file) =>
      !unchangedOnly ||
      s.pair.head.files.get(file)?.equals(s.pair.base?.files.get(file) ?? Buffer.alloc(0)),
  );
  const testSha256 =
    suite.runner === "probe"
      ? digest(suite.tests)
      : digest(files.map((f) => [f, hash(s.pair.head.files.get(f) ?? "")]));
  const out: Baseline = {
    runner: suite.runner,
    files,
    testSha256,
    outcomes: [],
    status: "inconclusive",
    reason: "Budget ended before the control suite finished.",
  };
  if (!files.length && suite.runner !== "probe") {
    out.reason =
      "No tests matched suite.files. Commit your tests or use --worktree and check the globs.";
    return out;
  }
  for (let i = 0; i < s.budget.limits.repetitions; i++) {
    if (!s.budget.canRun("baseline")) return out;
    const result = await observeSuite(s, suite, files, "baseline");
    out.outcomes.push(result);
    if (result.status === "error" || result.status === "timeout") {
      out.reason = result.reason;
      return out;
    }
  }
  if (!consistent(out.outcomes)) {
    out.status = "flaky";
    out.reason =
      "The original suite changed between attempts. Inspect repeated results before mutating.";
  } else if (out.outcomes[0]?.status === "passed") {
    out.status = "passed";
    out.reason = "The selected suite passed in fresh processes.";
  } else {
    out.status = "failed";
    out.reason =
      "The original suite consistently failed an assertion. Fix the baseline before mutating.";
  }
  return out;
}
