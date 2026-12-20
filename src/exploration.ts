import { z } from "zod";
import type { Profile } from "./budget.js";
import type { Json } from "./contracts.js";
import type { Property, PropertyResult } from "./properties.js";
import { propertyResultSchema } from "./properties.js";
import { digest } from "./safety.js";
import type { Session } from "./session.js";

export const explorationSchema = z.strictObject({
  id: z.string(),
  criterion: z.string(),
  contractSha256: z.string(),
  result: propertyResultSchema.nullable(),
  verdict: z.enum(["passed", "violation", "flaky", "inconclusive", "skipped"]),
  repeats: z.array(z.enum(["passed", "failed", "discarded", "error", "timeout"])),
  reason: z.string(),
});
export type Exploration = z.infer<typeof explorationSchema>;

export async function repeatExample(
  s: Session,
  spec: Property,
  args: Json[],
  check: number,
): Promise<Exploration["repeats"]> {
  const outcomes: Exploration["repeats"] = [];
  const phase = `${spec.id}/example`;
  for (let i = 0; i < s.budget.limits.repetitions; i++) {
    if (!s.budget.canRun(phase)) break;
    const data = await s.request(
      s.pair.head,
      { kind: "example", spec, args, check, clock: s.config.clock ?? null },
      phase,
    );
    outcomes.push(
      data.kind === "example" ? data.status : data.kind === "timeout" ? "timeout" : "error",
    );
  }
  return outcomes;
}

async function verifyFailure(
  s: Session,
  property: Property,
  out: Exploration,
  result: PropertyResult,
) {
  if (result.failedCheck === null || !result.counterexample) return;
  out.repeats = await repeatExample(s, property, result.counterexample, result.failedCheck);
  if (
    out.repeats.length !== s.budget.limits.repetitions ||
    out.repeats.some((v) => v === "error" || v === "timeout" || v === "discarded")
  ) {
    out.reason = "The reduced input could not be verified in clean processes.";
  } else if (out.repeats.every((x) => x === "failed")) {
    out.verdict = "violation";
    out.reason = `${result.reason} The same check failed again on the saved input.`;
  } else {
    out.verdict = "flaky";
    out.reason = "The reduced input did not fail consistently in fresh processes.";
  }
}

export async function explore(s: Session, profile: Profile, frozen: Exploration[] = []) {
  const checks: Exploration[] = [];
  for (const [index, property] of s.config.properties.entries()) {
    const out: Exploration = {
      id: property.id,
      criterion: property.criterion,
      contractSha256: digest(property),
      result: null,
      verdict: "inconclusive",
      repeats: [],
      reason: "Insufficient budget. Increase iterations, time or processes.",
    };
    checks.push(out);
    const saved = frozen.find(
      (e) => e.id === property.id && e.contractSha256 === out.contractSha256,
    )?.result;
    if (saved?.counterexample && saved.failedCheck !== null) {
      // Replaying the example skips generation, but later properties must retain their original quotas.
      s.budget.replayReservations.iterations += saved.iterations;
      s.budget.replayReservations.processes++;
      if (saved.shrinkInterrupted) s.budget.defer(`shrinking ${property.id}`);
      out.result = saved;
      await verifyFailure(s, property, out, saved);
      continue;
    }
    if (profile === "local") {
      out.verdict = "skipped";
      out.reason =
        "Local mode does not generate inputs. Replay a saved counterexample to check it.";
      continue;
    }
    const iterations = Math.floor(
      s.budget.remainingIterations / (s.config.properties.length - index),
    );
    if (!iterations || !s.budget.canRun(property.id, s.budget.limits.repetitions + 1)) {
      s.budget.defer(`property ${property.id}`);
      continue;
    }
    const data = await s.request(
      s.pair.head,
      {
        kind: "generate",
        spec: property,
        seed: s.config.seed,
        iterations,
        clock: s.config.clock ?? null,
      },
      `${property.id}/generate`,
    );
    if (data.kind !== "generate") {
      out.reason =
        "reason" in data ? data.reason : "Unexpected property result. Check the selected export.";
      s.budget.iterations += iterations;
      continue;
    }
    out.result = data.result;
    s.budget.iterations += data.result.iterations;
    out.reason = data.result.reason;
    if (data.result.shrinkInterrupted) s.budget.defer(`shrinking ${property.id}`);
    if (data.result.status === "passed") out.verdict = "passed";
    if (data.result.status === "failed") await verifyFailure(s, property, out, data.result);
  }
  return checks;
}
