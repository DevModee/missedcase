import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { Budget, limitsFor } from "./budget.js";
import { configSchema } from "./config.js";
import { type Json, moduleSchema } from "./contracts.js";
import { assertPublicData, digest, hash, projectFile, readJson, readText } from "./safety.js";
import { Session } from "./session.js";

const arg = z.int().min(0).max(31);
const relationSchema = z.strictObject({
  args: z.array(z.json()).min(1).max(32),
  transform: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("reverse"), arg }),
    z.strictObject({ kind: z.literal("duplicate"), arg }),
    z.strictObject({ kind: z.literal("increase"), arg, by: z.int().positive() }),
    z.strictObject({ kind: z.literal("swap"), arg, other: arg }),
    z.strictObject({ kind: z.literal("replace"), arg, value: z.json() }),
  ]),
  expect: z.enum(["same", "different", "double", "nondecreasing", "nonincreasing"]),
});
type Relation = z.infer<typeof relationSchema>;

const planSchema = z.strictObject({
  version: z.literal(1),
  module: moduleSchema,
  export: z.string().regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/),
  criterion: z.string().trim().min(1).max(512),
  cases: z.array(relationSchema).min(1).max(32),
  timeoutMs: z.int().min(100).max(120000).default(60000),
});

function expand(row: Relation, index: number) {
  const { args, transform: t } = row;
  const followUp = [...args];
  const value = args[t.arg];
  const error = new Error(
    `Invalid transformation in case ${index + 1}. Check argument indices and types in docs/metamorphic.md.`,
  );
  if (value === undefined) throw error;
  switch (t.kind) {
    case "reverse":
    case "duplicate":
      if (!Array.isArray(value)) throw error;
      followUp[t.arg] = t.kind === "reverse" ? [...value].reverse() : [...value, ...value];
      break;
    case "increase":
      if (
        typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        !Number.isSafeInteger(value + t.by)
      )
        throw error;
      followUp[t.arg] = value + t.by;
      break;
    case "swap": {
      const other = args[t.other];
      if (other === undefined) throw error;
      followUp[t.arg] = other;
      followUp[t.other] = value;
      break;
    }
    case "replace":
      followUp[t.arg] = t.value;
      break;
  }
  // Compare the inputs as the worker sees them after JSON serialization, including -0.
  if (isDeepStrictEqual(JSON.parse(JSON.stringify(args)), JSON.parse(JSON.stringify(followUp)))) {
    throw new Error(
      `Case ${index + 1} leaves the input unchanged. Pick a distinct follow-up input.`,
    );
  }
  return { ...row, followUp };
}

function matches(expect: Relation["expect"], before: Json, after: Json) {
  if (expect === "same" || expect === "different")
    return isDeepStrictEqual(before, after) === (expect === "same");
  if (typeof before !== "number" || typeof after !== "number") return null;
  if (expect === "nondecreasing") return after >= before;
  if (expect === "nonincreasing") return after <= before;
  if (
    !Number.isSafeInteger(before * 2) ||
    !Number.isSafeInteger(before) ||
    !Number.isSafeInteger(after)
  )
    return null;
  return after === before * 2;
}

export async function metamorphic(root: string, file: string) {
  if (!projectFile(file) || !file.endsWith(".json"))
    throw new Error("Choose a project-relative JSON relations file.");
  const input = readJson(root, file, 65536);
  assertPublicData(input);
  const parsed = planSchema.safeParse(input);
  if (!parsed.success)
    throw new Error(
      "Invalid relations plan. Check the module and 1 to 32 cases against docs/metamorphic.md.",
    );
  const plan = parsed.data;
  const cases = plan.cases.map(expand);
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

  async function observe(args: Json[]) {
    const call = { module: plan.module, export: plan.export, args };
    let first: Json | undefined;
    for (let i = 0; i < 2; i++) {
      const response = await session.observe(head, [call], "metamorphic");
      if (response.kind !== "observe" || response.values[0] === undefined)
        return {
          reason:
            "reason" in response ? response.reason : "No observation. Check the module and export.",
        };
      const value = response.values[0];
      if (first !== undefined && !isDeepStrictEqual(first, value))
        return { reason: "Repeated calls disagreed. Isolate the export and rerun." };
      first = value;
    }
    return { value: first };
  }

  const findings: Array<ReturnType<typeof expand> & { before: Json; after: Json }> = [];
  let checked = 0;
  let incomplete: string | null = null;
  for (const row of cases) {
    const before = await observe(row.args);
    if (before.value === undefined) {
      incomplete = before.reason ?? "Missing initial result.";
      break;
    }
    const after = await observe(row.followUp);
    if (after.value === undefined) {
      incomplete = after.reason ?? "Missing follow-up result.";
      break;
    }
    const passed = matches(row.expect, before.value, after.value);
    if (passed === null) {
      incomplete = "Use numeric outputs for ordering and safe integers for doubling.";
      break;
    }
    checked++;
    if (!passed) findings.push({ ...row, before: before.value, after: after.value });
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
    pending: incomplete ? cases[checked] : null,
    budget: budget.summary(),
  };
}
