import { unlinkSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { Budget, limitsFor } from "../../src/budget.js";
import { configSchema } from "../../src/config.js";
import { check } from "../../src/engine.js";
import { snapshots } from "../../src/git.js";
import { history, learn, rank } from "../../src/history.js";
import { cards, forget, remember } from "../../src/memory.js";
import { scan } from "../../src/mutation/operators.js";
import { replay } from "../../src/replay.js";
import { persist } from "../../src/report.js";
import { Session } from "../../src/session.js";
import { repo } from "../repository.js";

const contract = {
  id: "C1",
  module: "src/limit.ts",
  export: "valid",
  criterion: "Accept exactly at 18.",
  args: [18],
  expected: true,
  control: { args: [19], expected: false },
  boundary: "inclusive",
};
const fixed = "export const valid = (h:number) => h <= 18;\n";
const settings = { version: 1, cases: [contract], limits: { repetitions: 2, maxMutants: 1 } };
const config = configSchema.parse(settings);

function start() {
  const r = repo();
  const parent = r.commit({ "src/limit.ts": fixed.replace("<=", "<") }, "Fix a typo in a comment");
  const fix = r.commit(
    {
      "src/limit.ts": fixed,
      "tests/limit.test.ts": "// regression",
      "SPEC.md": "C1: Accept exactly at 18.",
    },
    "Fix the inclusive limit",
  );
  return { r, parent, fix };
}

it("treats subject matches as hints, links assertions and prevents temporal leakage", async () => {
  const { r, fix, parent } = start();
  const before = history(r.root, config);
  expect(before.hints).toMatchObject([
    {
      commit: fix,
      parent,
      status: "unverified",
      tests: ["tests/limit.test.ts"],
      contracts: ["SPEC.md"],
    },
  ]);
  expect(before.confirmed).toHaveLength(0);
  const proof = await learn(r.root, config, fix, "C1");
  expect(proof).toMatchObject({ fix, parent, inverseRepeats: 2, verification: "verified-fix" });
  const prior = history(r.root, config, parent);
  expect(prior.confirmed).toHaveLength(0);
  const same = new Session(
    snapshots(r.root, { worktree: false }),
    config,
    new Budget(limitsFor("quick")),
  );
  const ranked = rank(same, scan(same.pair, config, true).list, "history");
  expect(ranked[0]?.origin).toBeNull();
  r.commit({ "src/other.ts": "export const other = (x: number) => x * 2 > 10 && x <= 18;" });
  const next = r.commit({
    "src/other.ts": "export const other = (x: number) => x <= 18;",
    "src/a.ts": "export const n = (x:number) => x + 1;",
  });
  const another = { ...contract, module: "src/other.ts", export: "other" };
  const current = configSchema.parse({
    ...settings,
    cases: [another],
    suite: {
      runner: "probe",
      tests: [
        { id: "baseline", module: "src/other.ts", export: "other", args: [18], expected: true },
      ],
    },
  });
  const generic = await check(r.root, current, { strategy: "generic", diff: true });
  const guided = await check(r.root, current, { strategy: "history", diff: true });
  expect(generic.mutation?.results[0]?.candidate.file).toBe("src/a.ts");
  expect(guided.mutation?.results[0]?.candidate.file).toBe("src/other.ts");
  expect(guided.mutation?.results[0]?.origin).toMatchObject({ id: proof.id, fix, parent });
  expect(guided.mutation?.summary.detected).toBe(1);
  expect(generic.mutation?.summary.detected).toBe(0);
  expect(generic.budget.limits).toEqual(guided.budget.limits);
  expect(history(r.root, current, next).confirmed).toHaveLength(1);
  r.commit({ "src/other.ts": 'export const other = (x: string) => x <= "18";' });
  const different = new Session(
    snapshots(r.root, { worktree: false }),
    current,
    new Budget(limitsFor("quick")),
  );
  expect(
    rank(different, scan(different.pair, current, true).list, "history")[0]?.origin,
  ).toBeNull();
  persist(r.root, guided, current);
  unlinkSync(join(r.root, ".missedcase", "dna", `${proof.id}.json`));
  expect((await replay(r.root, current, guided.id)).id).toBe(guided.id);
});

it("rejects a plausible operator edit if its historical test passes on both revisions", async () => {
  const { r, fix } = start();
  const wrong = configSchema.parse({ ...settings, cases: [{ ...contract, args: [17] }] });
  await expect(learn(r.root, wrong, fix, "C1")).rejects.toThrow("passed-both");
  expect(history(r.root, wrong).confirmed).toEqual([]);
});

it("keeps verified committed cases separate from learned patterns, deduplicates and invalidates on change", async () => {
  const { r } = start();
  const report = await check(r.root, config);
  const ids = remember(r.root, config, report);
  const id = ids[0];
  if (!id) throw new Error("Missing card");
  expect(remember(r.root, config, report)).toEqual([]);
  expect(cards(r.root)).toHaveLength(1);
  expect(history(r.root, config).confirmed).toHaveLength(0);
  r.put("src/limit.ts", fixed.replace("<=", "<"));
  const withOther = configSchema.parse({
    ...settings,
    cases: [{ ...contract, id: "C0", args: [17], criterion: "Accept earlier values." }, contract],
  });
  const repeated = await check(r.root, withOther, { worktree: true });
  persist(r.root, repeated, withOther);
  expect(repeated.cases.map((c) => c.id)).toEqual(["C1", "C0"]);
  expect(repeated.memory).toMatchObject([{ id, status: "prioritized" }]);
  expect(repeated.cases[0]?.verdict).toBe("regression");
  expect(remember(r.root, config, repeated)).toEqual([]);
  const revised = configSchema.parse({
    ...settings,
    cases: [{ ...contract, criterion: "The business rule changed." }],
  });
  expect((await check(r.root, revised, { worktree: true })).memory).toMatchObject([
    { id, status: "review-required" },
  ]);
  expect(() => forget(r.root, "../config")).toThrow(/REG/);
  expect(forget(r.root, id)).toBe(id);
  expect(cards(r.root)).toHaveLength(0);
  expect((await replay(r.root, withOther, repeated.id)).id).toBe(repeated.id);
});
