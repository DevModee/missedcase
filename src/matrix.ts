import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { Budget, limitsFor } from "./budget.js";
import { configSchema } from "./config.js";
import { type Json, moduleSchema } from "./contracts.js";
import { assertPublicData, digest, hash, projectFile, readJson, readText } from "./safety.js";
import { Session } from "./session.js";

const scalar = z.union([z.boolean(), z.string().max(256), z.int(), z.null()]);
type Value = z.infer<typeof scalar>;
const arg = z.int().min(0).max(7);
const condition = z.union([
  z.strictObject({ arg, equals: scalar }),
  z.strictObject({ arg, atLeast: z.int32() }),
  z.strictObject({ arg, atMost: z.int32() }),
]);
const planSchema = z.strictObject({
  version: z.literal(1),
  module: moduleSchema,
  export: z.string().regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/),
  criterion: z.string().trim().min(1).max(512),
  axes: z.array(z.array(scalar).min(1).max(16)).min(1).max(8),
  rules: z
    .array(z.strictObject({ when: z.array(condition).min(1).max(16), expected: scalar }))
    .min(1)
    .max(32),
  otherwise: scalar,
  timeoutMs: z.int().min(100).max(120000).default(60000),
});

function expand(plan: z.infer<typeof planSchema>) {
  const axes = plan.axes.map((values) => new Set(values));
  for (const rule of plan.rules)
    for (const check of rule.when) {
      const axis = axes[check.arg];
      if (!axis) throw new Error("Unknown rule argument. Use a zero-based axis index.");
      if ("equals" in check) continue;
      if ([...axis].some((v) => typeof v !== "number"))
        throw new Error("Use only integers on a boundary axis.");
      const n = "atLeast" in check ? check.atLeast : check.atMost;
      for (const point of [n - 1, n, n + 1]) axis.add(point);
    }
  if (axes.reduce((n, axis) => n * axis.size, 1) > 64)
    throw new Error("More than 64 combinations after boundary expansion. Split the matrix.");
  let rows: Value[][] = [[]];
  for (const axis of axes) rows = rows.flatMap((row) => [...axis].map((value) => [...row, value]));
  const used = new Set<number>();
  const cases = rows.map((args) => {
    const hits = plan.rules.filter(({ when }, i) => {
      if (
        !when.every((check) => {
          const v = args[check.arg];
          if ("equals" in check) return v === check.equals;
          return (
            typeof v === "number" && ("atLeast" in check ? v >= check.atLeast : v <= check.atMost)
          );
        })
      )
        return false;
      used.add(i);
      return true;
    });
    if (hits.length > 1)
      throw new Error("Overlapping rules. Give each combination at most one matching rule.");
    return { args, expected: hits[0] ? hits[0].expected : plan.otherwise };
  });
  if (used.size !== plan.rules.length)
    throw new Error("Unreachable rule. Include a matching value on each axis.");
  return cases;
}

/** Expand the entire decision table before loading any implementation. */
export async function matrix(root: string, file: string) {
  if (!projectFile(file) || !file.endsWith(".json"))
    throw new Error("Choose a project-relative JSON matrix file.");
  const input = readJson(root, file, 65536);
  assertPublicData(input);
  const parsed = planSchema.safeParse(input);
  if (!parsed.success)
    throw new Error(
      "Invalid matrix. Check axes, rules, expected results and module against docs/matrix.md.",
    );
  const plan = parsed.data;
  const cases = expand(plan);
  const bytes = Buffer.from(readText(root, plan.module));
  const tree = hash(bytes);
  const head = {
    revision: "working",
    tree,
    files: new Map([[plan.module, bytes]]),
    locks: {},
    omitted: 0,
  };
  const budget = new Budget(
    limitsFor("standard", { timeoutMs: plan.timeoutMs, maxProcesses: 128, repetitions: 2 }),
  );
  const config = configSchema.parse({ version: 1, dependencies: "none" });
  const session = new Session({ root, head, base: null, worktree: true }, config, budget);
  const findings: Array<{ args: Value[]; expected: Value; actual: Json }> = [];
  let checked = 0;
  let incomplete: string | null = null;
  for (const { args, expected } of cases) {
    const call = { module: plan.module, export: plan.export, args };
    const observations: Json[] = [];
    for (let i = 0; i < 2; i++) {
      const response = await session.observe(head, [call], "matrix");
      if (response.kind !== "observe" || response.values[0] === undefined) {
        incomplete =
          "reason" in response ? response.reason : "No observation. Check the module and export.";
        break;
      }
      observations.push(response.values[0]);
    }
    const actual = observations[0];
    if (actual === undefined || incomplete) break;
    if (!isDeepStrictEqual(actual, observations[1])) {
      incomplete = "Repeated calls disagreed. Isolate the export and rerun.";
      break;
    }
    checked++;
    if (!isDeepStrictEqual(expected, actual)) findings.push({ args, expected, actual });
  }
  const exitCode = findings.length ? 1 : incomplete ? 2 : 0;
  return {
    exitCode,
    status: exitCode === 1 ? "failed" : exitCode === 2 ? "inconclusive" : "passed",
    criterion: plan.criterion,
    module: plan.module,
    export: plan.export,
    moduleSha256: tree,
    planSha256: digest(plan),
    total: cases.length,
    checked,
    findings,
    incomplete,
    pending: incomplete ? cases[checked]?.args : null,
    budget: budget.summary(),
  };
}
