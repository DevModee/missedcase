import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { Budget, limitsFor } from "./budget.js";
import { configSchema } from "./config.js";
import { idSchema, type Json, moduleSchema } from "./contracts.js";
import { assertPublicData, digest, hash, projectFile, readJson, readText } from "./safety.js";
import { Session } from "./session.js";

const transition = z.strictObject({
  from: idSchema,
  export: z.string().regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/),
  args: z.array(z.json()).max(8).default([]),
  expected: z.json(),
  to: idSchema,
});
const schema = z.strictObject({
  version: z.literal(1),
  criterion: z.string().trim().min(1).max(512),
  module: moduleSchema,
  initial: idSchema,
  transitions: z.array(transition).min(1).max(32),
  depth: z.int().min(1).max(8),
  timeoutMs: z.int().min(100).max(120000).default(60000),
});
type Step = z.infer<typeof transition>;
type Plan = z.infer<typeof schema>;

// Each path includes every intermediate observation, even when it ends in a cycle.
function expand(plan: Plan) {
  const edges = new Map<string, Step[]>();
  for (const step of plan.transitions) {
    const options = edges.get(step.from) ?? [];
    if (options.some((s) => s.export === step.export && isDeepStrictEqual(s.args, step.args)))
      throw new Error("Ambiguous transition. Give each state and call one expected outcome.");
    options.push(step);
    edges.set(step.from, options);
  }
  const paths: Step[][] = [];
  const used = new Set<Step>();
  function visit(state: string, path: Step[]) {
    const next = edges.get(state);
    if (path.length === plan.depth || !next) {
      if (paths.length === 64)
        throw new Error("More than 64 sequences. Reduce the depth or split the model.");
      paths.push(path);
      return;
    }
    for (const step of next) {
      used.add(step);
      visit(step.to, [...path, step]);
    }
  }
  visit(plan.initial, []);
  if (used.size !== plan.transitions.length)
    throw new Error("Unreachable transition. Check the initial state, depth and state names.");
  return paths;
}

type Failure = { sequence: Step[]; actual: Json };
type Result = { error: string } | { failure: Failure | null };
type Run = (path: Step[]) => Promise<Result>;

// Only delete loops. The remaining calls must follow the original model and end
// on the same failing edge with the same observed value.
async function reduceSequence(original: Failure, run: Run) {
  let best = original;
  const target = original.sequence.at(-1);
  for (let size = best.sequence.length - 1; size > 0; size--) {
    for (let i = 0; i + size < best.sequence.length; i++) {
      const path = best.sequence;
      if (path[i]?.from !== path[i + size]?.from) continue;
      const result = await run([...path.slice(0, i), ...path.slice(i + size)]);
      if ("error" in result) return { best, incomplete: result.error };
      if (
        result.failure &&
        result.failure.sequence.at(-1) === target &&
        isDeepStrictEqual(result.failure.actual, original.actual)
      ) {
        best = result.failure;
        size = best.sequence.length;
        break;
      }
    }
  }
  return { best, incomplete: null };
}

export async function stateful(root: string, file: string) {
  if (!projectFile(file) || !file.endsWith(".json"))
    throw new Error("Choose a project-relative JSON state model.");
  const input = readJson(root, file, 65536);
  assertPublicData(input);
  if (!isDeepStrictEqual(input, JSON.parse(JSON.stringify(input))))
    throw new Error(
      "Use JSON values that survive serialization. Replace negative zero or overflow.",
    );
  const parsed = schema.safeParse(input);
  if (!parsed.success)
    throw new Error(
      "Invalid state model. Check transitions, depth and module against docs/stateful.md.",
    );
  const plan = parsed.data;
  const paths = expand(plan);
  const bytes = Buffer.from(readText(root, plan.module));
  const head = {
    revision: "working",
    tree: hash(bytes),
    files: new Map([[plan.module, bytes]]),
    locks: {},
    omitted: 0,
  };
  const budget = new Budget(
    limitsFor("standard", {
      timeoutMs: plan.timeoutMs,
      maxProcesses: 192,
      repetitions: 2,
    }),
  );
  const config = configSchema.parse({ version: 1, dependencies: "none" });
  const session = new Session({ root, head, base: null, worktree: true }, config, budget);

  const run: Run = async (path) => {
    const calls = path.map((step) => ({
      module: plan.module,
      export: step.export,
      args: step.args,
    }));
    const first = await session.observe(head, calls, "stateful");
    if (first.kind !== "observe")
      return { error: "reason" in first ? first.reason : "No result. Check the module exports." };
    const repeat = await session.observe(head, calls, "stateful");
    if (repeat.kind !== "observe")
      return { error: "reason" in repeat ? repeat.reason : "No result. Check the module exports." };
    if (!isDeepStrictEqual(first.values, repeat.values))
      return { error: "Repeated sequences disagreed. Check random inputs and external state." };
    for (const [i, step] of path.entries()) {
      const actual = first.values[i];
      if (actual === undefined)
        return { error: "Missing observation. Return a JSON value for every call." };
      if (!isDeepStrictEqual(actual, step.expected))
        return { failure: { sequence: path.slice(0, i + 1), actual } };
    }
    return { failure: null };
  };

  let checked = 0;
  let incomplete: string | null = null;
  let finding = null;
  for (const path of paths) {
    const result = await run(path);
    if ("error" in result) {
      incomplete = result.error;
      break;
    }
    checked++;
    if (result.failure) {
      const { best, incomplete: shrinkError } = await reduceSequence(result.failure, run);
      finding = { ...best, originalLength: result.failure.sequence.length, shrinkError };
      break;
    }
  }
  const exitCode = finding ? 1 : incomplete ? 2 : 0;
  return {
    exitCode,
    status: finding ? "failed" : incomplete ? "inconclusive" : "passed",
    criterion: plan.criterion,
    module: plan.module,
    moduleSha256: head.tree,
    planSha256: digest(plan),
    total: paths.length,
    checked,
    finding,
    incomplete,
    pending: incomplete ? paths[checked] : null,
    budget: budget.summary(),
  };
}
