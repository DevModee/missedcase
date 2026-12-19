import { isDeepStrictEqual } from "node:util";
import * as fc from "fast-check";
import { z } from "zod";
import { projectFile } from "./safety.js";

const index = z.int().min(0).max(7);
const argument = z.strictObject({ arg: index });
const bound = z.union([z.number(), argument]);
const length = z.int().min(0).max(64).default(16);
const limits = { min: z.int32(), max: z.int32() };
const generator = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("integer"), ...limits }),
  z.strictObject({ kind: z.literal("integers"), ...limits, maxLength: length }),
  z.strictObject({ kind: z.literal("string"), maxLength: length }),
  z.strictObject({ kind: z.literal("boolean") }),
]);
const check = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("integer") }),
  z.strictObject({ kind: z.literal("range"), min: bound, max: bound }),
  z.strictObject({ kind: z.literal("ascending") }),
  z.strictObject({ kind: z.literal("permutation"), arg: index }),
  z.strictObject({ kind: z.literal("equals"), arg: index }),
  z.strictObject({ kind: z.literal("idempotent") }),
  z.strictObject({
    kind: z.literal("comparison"),
    arg: index,
    op: z.enum(["<", "<=", ">", ">="]),
    bound,
  }),
]);
const precondition = z.strictObject({
  arg: index,
  min: z.number().optional(),
  max: z.number().optional(),
});

export const propertySchema = z
  .strictObject({
    id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/),
    criterion: z.string().trim().min(1).max(2048),
    module: z
      .string()
      .regex(/\.[cm]?[jt]s$/)
      .refine(projectFile, "Use a project-relative module path"),
    export: z.string().regex(/^[a-zA-Z_$][a-zA-Z0-9_$]*$/),
    generators: z.array(generator).min(1).max(8),
    preconditions: z.array(precondition).max(16).default([]),
    checks: z.array(check).min(1).max(16),
  })
  .superRefine(({ generators, preconditions, checks }, ctx) => {
    const numeric = (i: number) => generators[i]?.kind === "integer";
    const valid = (b: z.infer<typeof bound>) => typeof b === "number" || numeric(b.arg);
    generators.forEach((g, i) => {
      if ("min" in g && g.min > g.max)
        ctx.addIssue({
          code: "custom",
          path: ["generators", i],
          message: "Minimum exceeds maximum",
        });
    });
    preconditions.forEach(({ arg, min, max }, i) => {
      if (
        !numeric(arg) ||
        (min === undefined && max === undefined) ||
        (min ?? -Infinity) > (max ?? Infinity)
      )
        ctx.addIssue({
          code: "custom",
          path: ["preconditions", i],
          message: "Give an integer argument and ordered bounds",
        });
    });
    checks.forEach((c, i) => {
      if (
        (c.kind === "idempotent" && generators.length !== 1) ||
        (c.kind === "permutation" && generators[c.arg]?.kind !== "integers") ||
        (c.kind === "equals" && !generators[c.arg]) ||
        (c.kind === "comparison" && (!numeric(c.arg) || !valid(c.bound))) ||
        (c.kind === "range" &&
          (!valid(c.min) ||
            !valid(c.max) ||
            (typeof c.min === "number" && typeof c.max === "number" && c.min > c.max)))
      )
        ctx.addIssue({
          code: "custom",
          path: ["checks", i],
          message: "Match check arguments and bounds to the generators",
        });
    });
  });
export type Property = z.infer<typeof propertySchema>;
type Target = (...args: unknown[]) => unknown;

const input = z.union([z.int32(), z.string().max(64), z.boolean(), z.array(z.int32()).max(64)]);
type Input = z.infer<typeof input>;
const vector = z.array(input).min(1).max(8);
const count = z.int().nonnegative();
export const propertyResultSchema = z
  .strictObject({
    status: z.enum(["passed", "failed", "unevaluated", "error"]),
    seed: z.int(),
    fastCheckVersion: z.string().min(1).max(80),
    iterations: count,
    accepted: count,
    discarded: count,
    discardedExamples: z.array(vector).max(3),
    failedCheck: z.int().min(0).max(15).nullable(),
    counterexample: vector.nullable(),
    shrinkPath: z
      .string()
      .regex(/^\d+(:\d+)*$/)
      .nullable(),
    shrinks: count,
    shrinkInterrupted: z.boolean(),
    reason: z.string().min(1).max(256),
  })
  .refine(
    (r) =>
      r.iterations === r.accepted + r.discarded &&
      r.discardedExamples.length <= r.discarded &&
      (r.status === "unevaluated" || r.status === "error" || r.accepted > 0) &&
      (r.status !== "unevaluated" || r.accepted === 0) &&
      (r.status === "failed"
        ? r.failedCheck !== null && r.counterexample !== null && r.shrinkPath !== null
        : r.failedCheck === null &&
          r.counterexample === null &&
          r.shrinkPath === null &&
          !r.shrinkInterrupted &&
          r.shrinks === 0),
    "Property evidence does not match the status and iteration counts",
  );
export type PropertyResult = z.infer<typeof propertyResultSchema>;

function inputs(g: z.infer<typeof generator>): {
  arbitrary: fc.Arbitrary<Input>;
  edges: [Input, Input, Input];
} {
  switch (g.kind) {
    case "integer":
      return {
        arbitrary: fc.integer(g),
        edges: [g.min, g.max, Math.max(g.min, Math.min(0, g.max))],
      };
    case "integers":
      return {
        arbitrary: fc.array(fc.integer(g), { maxLength: g.maxLength }),
        edges: [[], [g.max].slice(0, g.maxLength), [g.max, g.min, g.min].slice(0, g.maxLength)],
      };
    case "string":
      return {
        arbitrary: fc.string({ maxLength: g.maxLength }),
        edges: ["", "x".repeat(g.maxLength), "aa".slice(0, g.maxLength)],
      };
    case "boolean":
      return { arbitrary: fc.boolean(), edges: [false, true, false] };
  }
}

function inDomain(spec: Property, args: unknown[]) {
  return (
    args.length === spec.generators.length &&
    spec.generators.every((g, i) => {
      const value = args[i];
      switch (g.kind) {
        case "integer":
          return (
            typeof value === "number" && Number.isInteger(value) && value >= g.min && value <= g.max
          );
        case "integers":
          return (
            Array.isArray(value) &&
            value.length <= g.maxLength &&
            Array.from(value).every((n) => Number.isInteger(n) && n >= g.min && n <= g.max)
          );
        case "string":
          return typeof value === "string" && value.length <= g.maxLength;
        case "boolean":
          return typeof value === "boolean";
        default:
          return false;
      }
    }) &&
    spec.preconditions.every(({ arg, min, max }) => {
      const n = args[arg] as number;
      return n >= (min ?? -Infinity) && n <= (max ?? Infinity);
    })
  );
}

async function satisfies(
  c: z.infer<typeof check>,
  spec: Property,
  target: Target,
  args: unknown[],
  value: unknown,
) {
  const resolve = (b: z.infer<typeof bound>) =>
    typeof b === "number" ? b : (args[b.arg] as number);
  switch (c.kind) {
    case "integer":
      return Number.isInteger(value);
    case "range": {
      const low = resolve(c.min),
        high = resolve(c.max);
      if (low > high) throw new Error("Empty output range");
      return typeof value === "number" && value >= low && value <= high;
    }
    case "comparison": {
      const x = args[c.arg] as number,
        y = resolve(c.bound);
      return value === { "<": x < y, "<=": x <= y, ">": x > y, ">=": x >= y }[c.op];
    }
    case "equals":
      return isDeepStrictEqual(value, args[c.arg]);
    case "ascending": {
      if (!Array.isArray(value)) return false;
      let last = -Infinity;
      for (const n of value) {
        if (!Number.isFinite(n) || n < last) return false;
        last = n;
      }
      return true;
    }
    case "permutation": {
      const numbers = args[c.arg] as number[];
      const ascending = (a: number, b: number) => a - b;
      return (
        Array.isArray(value) &&
        value.length === numbers.length &&
        value.every(Number.isInteger) &&
        isDeepStrictEqual(value.toSorted(ascending), numbers.toSorted(ascending))
      );
    }
    case "idempotent": {
      if (!inDomain(spec, [value]))
        throw new Error("Cannot reapply the function outside its domain");
      return isDeepStrictEqual(structuredClone(value), await target(structuredClone(value)));
    }
  }
}

// A numeric outcome identifies the first violated postcondition. Preserve it during shrinking.
async function evaluate(spec: Property, target: Target, args: unknown[]) {
  try {
    if (!inDomain(spec, args)) return "discarded";
    const value = await target(...structuredClone(args));
    for (const [i, rule] of spec.checks.entries()) {
      if (!(await satisfies(rule, spec, target, args, value))) return i;
    }
    return "passed";
  } catch {
    return "error";
  }
}

export async function checkExample(
  spec: Property,
  target: Target,
  args: unknown[],
  expectedCheck?: number | null,
): Promise<"passed" | "failed" | "discarded" | "error"> {
  const outcome = await evaluate(spec, target, args);
  if (typeof outcome !== "number") return outcome;
  return expectedCheck == null || outcome === expectedCheck ? "failed" : "error";
}

export async function runProperty(
  spec: Property,
  target: Target,
  seed: number,
  maxIterations: number,
): Promise<PropertyResult> {
  if (!Number.isSafeInteger(maxIterations) || maxIterations < 0 || !Number.isSafeInteger(seed))
    throw new RangeError("Specify an integer seed and a nonnegative iteration budget.");
  const result: PropertyResult = {
    status: "unevaluated",
    reason: "No generated input met the preconditions.",
    seed,
    fastCheckVersion: fc.__version,
    iterations: 0,
    accepted: 0,
    discarded: 0,
    discardedExamples: [],
    failedCheck: null,
    counterexample: null,
    shrinkPath: null,
    shrinks: 0,
    shrinkInterrupted: false,
  };
  if (maxIterations === 0) return { ...result, reason: "No iterations remaining." };
  const generators = spec.generators.map(inputs);
  const args = fc.tuple(...generators.map((g) => g.arbitrary));
  const examples: [Input[]][] = [
    [generators.map((g) => g.edges[0])],
    [generators.map((g) => g.edges[1])],
    [generators.map((g) => g.edges[2])],
  ];
  const property = fc.property(args, async (values) => {
    if (result.iterations >= maxIterations) throw new fc.PreconditionFailure(true);
    result.iterations++;
    const outcome = await evaluate(spec, target, values);
    if (outcome === "discarded") {
      result.discarded++;
      if (result.discardedExamples.length < 3) result.discardedExamples.push(values);
      fc.pre(false);
    }
    result.accepted++;
    if (outcome === "error") {
      result.status = "error";
      result.reason =
        "The target or contract could not run. Check the input domain and the export.";
      throw new fc.PreconditionFailure(true);
    }
    if (typeof outcome === "number") result.failedCheck ??= outcome;
    return outcome !== result.failedCheck;
  });
  await fc.assert(property, {
    seed,
    numRuns: maxIterations,
    examples,
    noDefaultPlugins: true,
    noGlobalPlugins: true,
    plugins: [
      () => ({
        onAllRunsComplete(run) {
          result.seed = run.seed;
          if (result.status === "error") {
            result.failedCheck = null;
          } else if (run.counterexample && result.failedCheck !== null) {
            result.status = "failed";
            result.counterexample = run.counterexample[0];
            result.shrinkPath = run.counterexamplePath;
            result.shrinks = run.numShrinks;
            result.shrinkInterrupted = run.interrupted;
            result.reason = `Postcondition ${result.failedCheck + 1} failed.`;
          } else if (run.failed) {
            result.status = "error";
            result.reason = "The generator could not complete. Check the property configuration.";
          } else if (result.accepted > 0) {
            result.status = "passed";
            result.reason = "No violations in the accepted inputs.";
          }
        },
      }),
    ],
  });
  return result;
}
