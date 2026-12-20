import { existsSync, readdirSync } from "node:fs";
import { z } from "zod";
import { Budget, limitsFor } from "./budget.js";
import type { Config } from "./config.js";
import { type Direct, directSchema } from "./contracts.js";
import { commonBase, git, parents, revision, snapshots } from "./git.js";
import { sourceFile } from "./mutation/diff.js";
import { type Candidate, candidateSchema, mutate, scan, tokens } from "./mutation/operators.js";
import {
  assertPublicData,
  digest,
  hash,
  inside,
  projectFile,
  readJson,
  saveLocal,
} from "./safety.js";
import { attemptSchema, Session } from "./session.js";
import { caseResultSchema, runAssertion, stable, verifyCase } from "./verify.js";

const sha = z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/);
const pin = z.string().regex(/^[a-f0-9]{64}$/);
export const originSchema = z.strictObject({
  id: z.string().regex(/^DNA-[A-F0-9]{20}$/),
  parent: sha,
  fix: sha,
  criterion: z.string(),
  module: z.string(),
  category: z.enum([
    "comparison-boundary",
    "nullish-default",
    "boolean-logic",
    "numeric-arithmetic",
    "numeric-rounding",
  ]),
  reason: z.string(),
});
export type Origin = z.infer<typeof originSchema>;
const recordSchema = z.strictObject({
  version: z.literal(1),
  parent: sha,
  fix: sha,
  parentTree: pin,
  fixTree: pin,
  seed: z.int(),
  node: z.string(),
  clock: z.string().nullable(),
  contract: directSchema,
  mutation: candidateSchema,
  verification: caseResultSchema,
  inverseSha256: pin,
  inverseOutputs: z.array(z.json()).min(2),
  attempts: z.array(attemptSchema),
});
type Pattern = z.infer<typeof recordSchema>;
function key(p: Pattern): string {
  const { attempts, ...record } = p;
  return `DNA-${digest({ ...record, attempts: attempts.map((a) => [a.phase, a.evidenceSha256]) })
    .slice(0, 20)
    .toUpperCase()}`;
}
function category(c: Candidate): Origin["category"] | null {
  if (c.operandType === "unknown") return null;
  switch (c.operator) {
    case "boundary":
      return c.operandType === "boolean" ? null : "comparison-boundary";
    case "logical":
      return c.operandType === "boolean" ? "boolean-logic" : null;
    case "fallback":
      return "nullish-default";
    case "arithmetic":
      return c.operandType === "number" ? "numeric-arithmetic" : null;
    case "rounding":
      return c.operandType === "number" ? "numeric-rounding" : null;
    default:
      return null;
  }
}
function eligible(c: Candidate, t: Direct) {
  if (
    "observe" in t ||
    t.module !== c.file ||
    c.callable !== t.export ||
    t.intent !== "verify" ||
    t.reference ||
    !category(c)
  )
    return false;
  if (!t.boundary) return c.operator !== "boundary";
  const expected = t.boundary === "inclusive" ? ["<=", ">="] : ["<", ">"];
  return c.operator === "boundary" && expected.includes(c.from);
}

export async function learn(root: string, config: Config, ref: string, caseId: string) {
  const contract = config.cases.find((c) => c.id === caseId);
  if (
    !contract ||
    "observe" in contract ||
    !("args" in contract) ||
    contract.intent !== "verify" ||
    contract.reference
  )
    throw new Error("Choose a direct verification case with an expected output and control.");
  const fix = revision(root, ref);
  const parent = parents(root, fix);
  if (parent.length !== 1)
    throw new Error("Learning requires one parent. Choose a non-merge correction.");
  const pair = snapshots(root, { head: fix, base: parent[0], worktree: false });
  if (!pair.base) throw new Error("Fetch the parent commit to learn a pattern.");
  const old = pair.base.files.get(contract.module)?.toString();
  if (!old)
    throw new Error("No prior module to compare. Choose a correction to an existing export.");
  const historical = scan(pair, config, true).list.filter((c) => eligible(c, contract));
  const matches = historical.filter((c) => {
    const inverse = mutate(pair.head, c).get(c.file);
    return inverse && tokens(c.file, inverse) === tokens(c.file, old);
  });
  const candidate = matches[0];
  if (!candidate || matches.length !== 1)
    throw new Error(
      "No unique typed inversion matches the parent. Choose an isolated supported fix and declare boundary only for comparisons.",
    );
  const budget = new Budget(limitsFor(config.profile, config.limits));
  const session = new Session(pair, config, budget);
  const result = await verifyCase(session, contract);
  if (result.verdict !== "verified-fix")
    throw new Error(
      `Historical assertion was ${result.verdict}. Confirm that it fails on the parent and passes on the fix.`,
    );
  const overlay = mutate(pair.head, candidate);
  const inverse = [];
  for (let i = 0; i < budget.limits.repetitions; i++) {
    inverse.push(
      await runAssertion(session, pair.head, contract, false, "history/inverse", overlay),
    );
  }
  if (
    !stable(inverse) ||
    inverse.some(
      (v) => v.status !== "failed" || digest(v.actual) !== digest(result.before[0]?.actual),
    )
  )
    throw new Error(
      "The reverse edit did not reproduce the original failure. No pattern was saved.",
    );
  const proof = recordSchema.parse({
    version: 1,
    parent: pair.base.revision,
    fix,
    parentTree: pair.base.tree,
    fixTree: pair.head.tree,
    seed: config.seed,
    node: process.version,
    clock: config.clock ?? null,
    contract,
    mutation: candidate,
    verification: result,
    inverseSha256: hash(overlay.get(candidate.file) ?? ""),
    inverseOutputs: inverse.map((v) => v.actual),
    attempts: session.attempts,
  });
  const id = key(proof);
  assertPublicData(proof);
  saveLocal(root, `dna/${id}.json`, proof);
  return {
    id,
    parent: proof.parent,
    fix,
    criterion: contract.id,
    module: contract.module,
    mutation: candidate,
    verification: result.verdict,
    inverseRepeats: inverse.length,
  };
}

function patterns(root: string): Pattern[] {
  const dir = inside(root, ".missedcase/dna");
  if (!existsSync(dir)) return [];
  const list: Pattern[] = [];
  for (const file of readdirSync(dir).sort()) {
    if (!/^DNA-[A-F0-9]{20}\.json$/.test(file)) continue;
    const data = recordSchema.safeParse(readJson(dir, file));
    if (
      !data.success ||
      `${key(data.data)}.json` !== file ||
      data.data.verification.verdict !== "verified-fix" ||
      !eligible(data.data.mutation, data.data.contract)
    )
      throw new Error("A Project DNA record changed. Relearn the pattern from its source commit.");
    assertPublicData(data.data);
    list.push(data.data);
  }
  return list;
}

/** A fix is eligible at a target only when it is already reachable from the target's base. */
export function rank(session: Session, candidates: Candidate[], strategy: Config["strategy"]) {
  const fallback = candidates.map((candidate) => ({ candidate, origin: null as Origin | null }));
  const { base, head, worktree, root } = session.pair;
  if (strategy !== "history" || !base) return fallback;
  const pool = patterns(root).filter((p) => {
    if (!worktree && p.fix === head.revision) return false;
    try {
      return (
        commonBase(root, base.revision, p.fix) === p.fix && parents(root, p.fix)[0] === p.parent
      );
    } catch {
      return false;
    }
  });
  for (const item of fallback) {
    const c = item.candidate;
    const family = category(c);
    if (!session.config.extendedOperators && family !== "comparison-boundary") continue;
    if (!family) continue;
    const applicable = session.config.cases.find((t) => "args" in t && eligible(c, t));
    if (!applicable) continue;
    const match = pool.find(
      (p) =>
        p.mutation.operator === c.operator &&
        p.mutation.from === c.from &&
        p.mutation.to === c.to &&
        p.mutation.context === c.context &&
        p.mutation.operandType === c.operandType,
    );
    if (match)
      item.origin = {
        id: key(match),
        parent: match.parent,
        fix: match.fix,
        criterion: match.contract.id,
        module: match.contract.module,
        category: family,
        reason: `Same ${c.operandType} ${c.operator}, ${c.context} expression and approved ${applicable.id} contract. Reuse the confirmed inverse operator.`,
      };
  }
  return fallback.sort((a, b) => Number(!!b.origin) - Number(!!a.origin));
}

export function history(root: string, config: Config, ref = "HEAD", limit = 100) {
  const head = revision(root, ref);
  const log = git(root, [
    "log",
    "-z",
    `--max-count=${Math.min(500, Math.max(1, limit))}`,
    "--no-merges",
    "--no-renames",
    "--name-only",
    "--format=%x00%H%x00%P%x00%s",
    head,
    "--",
  ]).toString();
  const hints = [];
  const modules = new Map<
    string,
    { changes: string[]; possibleFixes: string[]; tests: Set<string>; contracts: Set<string> }
  >();
  const contractChanges = [];
  const rows = log
    .replace(/^\0/, "")
    .split(/\0\0(?=[a-f0-9]{40}(?:[a-f0-9]{24})?\0)/)
    .filter(Boolean);
  // A commit subject is only a hint. It is never persisted or printed.
  for (const row of rows) {
    const [commit, parent, subject, ...paths] = row.split("\0");
    if (!commit || !subject || !sha.safeParse(commit).success) continue;
    const files = paths.map((f) => f.replace(/^\n/, "")).filter(projectFile);
    const tests = files.filter(
      (f) => /\.[cm]?[jt]sx?$/i.test(f) && /(?:^|[./_-])(?:spec|tests?)(?:[./_-]|$)/i.test(f),
    );
    const contracts = files.filter(
      (f) =>
        /(?:^|\/)(?:spec\.md|missedcase\.json|contracts?\/)/i.test(f) ||
        f === config.review?.source,
    );
    const sources = files.filter((f) => sourceFile(f, config));
    const signal = /\b(?:fix(?:es|ed)?|bug|regression|correct(?:s|ed)?|off.by.one|revert)\b/i.test(
      subject,
    );
    if (signal && parent)
      hints.push({ status: "unverified", commit, parent, modules: sources, tests, contracts });
    if (contracts.length) contractChanges.push({ commit, files: contracts });
    for (const file of sources) {
      const data = modules.get(file) ?? {
        changes: [] as string[],
        possibleFixes: [] as string[],
        tests: new Set<string>(),
        contracts: new Set<string>(),
      };
      data.changes.push(commit);
      if (signal) data.possibleFixes.push(commit);
      for (const test of tests) data.tests.add(test);
      for (const source of contracts) data.contracts.add(source);
      modules.set(file, data);
    }
  }
  const confirmed = patterns(root)
    .filter((p) => {
      try {
        return commonBase(root, head, p.fix) === p.fix;
      } catch {
        return false;
      }
    })
    .map((p) => ({
      id: key(p),
      fix: p.fix,
      parent: p.parent,
      module: p.contract.module,
      case: p.contract.id,
      criterion: p.contract.criterion,
      operator: [p.mutation.from, p.mutation.to],
      type: p.mutation.operandType,
      context: p.mutation.context,
      verification: p.verification.verdict,
      inverseSha256: p.inverseSha256,
    }));
  return {
    head,
    hints,
    confirmed,
    contractChanges,
    modules: [...modules].map(([module, d]) => ({
      module,
      commits: d.changes,
      possibleFixes: d.possibleFixes,
      tests: [...d.tests],
      contracts: [...d.contracts],
      confirmed: confirmed.filter((row) => row.module === module).map((row) => row.id),
    })),
  };
}
