import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { check } from "../../src/engine.js";
import { replay } from "../../src/replay.js";
import { persist } from "../../src/report.js";
import { repo } from "../repository.js";

const target = { module: "coupon.ts", export: "valid" };
const contract = {
  ...target,
  id: "C1",
  criterion: "Accept through 18.",
  args: [18],
  expected: true,
  control: { args: [19], expected: false },
};
const early = { ...target, id: "early", args: [17], expected: true };
const late = { ...target, id: "late", args: [19], expected: false };
const simple = {
  version: 1,
  limits: { repetitions: 2 },
  suite: { runner: "probe", tests: [early, late] },
};
function project() {
  const r = repo();
  r.commit({ "coupon.ts": "export const valid = (h: number) => h < 18" });
  r.commit({ "coupon.ts": "export const valid = (h: number) => h <= 18" });
  return r;
}

it("proves an extra kill over the same surviving mutation and corroborates with focused V8 coverage", async () => {
  const r = project();
  const config = configSchema.parse({ ...simple, cases: [contract] });
  const report = await check(r.root, config, { diff: true });
  expect(report.mutation?.summary).toMatchObject({
    denominator: 1,
    score: 0,
    augmentedScore: 100,
    additional: 1,
    review: 0,
  });
  expect(report.mutation?.results[0]).toMatchObject({
    kind: "synthetic",
    status: "survived",
    detectedBy: "C1",
    witness: { args: [18], original: true, mutated: false },
    ghost: { test: "early", expected: true, mutated: false },
  });
  expect(report.exitCode).toBe(0);
  persist(r.root, report, config);
  expect((await replay(r.root, config, report.id)).id).toBe(report.id);
  expect(r.git("diff", "--stat")).toBe("");
});

it("keeps unexamined survivors in the denominator, enforces thresholds and accounts for limited scope", async () => {
  const r = project();
  const config = configSchema.parse({ ...simple, minScore: 100 });
  const weak = await check(r.root, config, { diff: true });
  expect(weak.exitCode).toBe(1);
  expect(weak.mutation?.summary).toMatchObject({ denominator: 1, score: 0, review: 1 });
  r.commit({ "coupon.ts": "export const valid = (h:number) => h <= 18 && h >= 0" });
  const limited = await check(r.root, config, {
    diff: true,
    limits: { maxMutants: 1 },
    minScore: 0,
  });
  expect(limited.budget.partial).toBe(true);
  expect(limited.mutation?.unexecuted).toBe(2);
  expect(limited.exitCode).toBe(2);
  const local = await check(r.root, configSchema.parse(simple), { profile: "local" });
  expect(local.mutation).toBeNull();
  expect(local.budget.mutants).toBe(0);
});

it("counts a detected mutation on a real node:test suite and leaves comment-only diffs unscored", async () => {
  const r = project();
  r.commit({
    "coupon.test.ts": `import {test} from 'node:test';
import assert from 'node:assert/strict';
import {valid} from './coupon.ts';
test('exact',()=>assert.equal(valid(18),true));`,
  });
  const config = configSchema.parse({
    version: 1,
    limits: { repetitions: 2 },
    suite: { runner: "node" },
  });
  const full = await check(r.root, config);
  expect(full.mutation?.summary).toMatchObject({ detected: 1, score: 100 });
  r.commit({ "coupon.ts": "export const valid = (h: number) => h <= 18 // comment" });
  const scoped = await check(r.root, config, { diff: true });
  expect(scoped.mutation?.summary).toMatchObject({
    denominator: 0,
    score: null,
    augmentedScore: null,
  });
  expect(scoped.exitCode).toBe(0);
});

it("requires a complete finite domain for an exclusion and reopens it as a sample", async () => {
  const r = project();
  const domain = {
    case: "C1",
    inputs: [[17], [19]],
    scope: "complete",
    justification: "Only the two table values are valid.",
  };
  const input = {
    ...simple,
    cases: [{ ...contract, args: [17], criterion: "Accept the lower table value." }],
    domains: [domain],
  };
  const complete = await check(r.root, configSchema.parse(input));
  expect(complete.mutation?.summary).toMatchObject({ excluded: 1, denominator: 0, score: null });
  expect(complete.mutation?.results[0]?.search?.checked).toBe(2);
  const sample = await check(
    r.root,
    configSchema.parse({ ...input, domains: [{ ...domain, scope: "sample" }] }),
  );
  expect(sample.mutation?.summary).toMatchObject({ excluded: 0, review: 1, denominator: 1 });
  const different = await check(
    r.root,
    configSchema.parse({ ...input, domains: [{ ...domain, inputs: [[17], [18], [19]] }] }),
  );
  expect(different.mutation?.results[0]).toMatchObject({
    status: "survived",
    witness: { args: [18], original: true, mutated: false },
    review: false,
  });
});

it("does not count module load failures as kills", async () => {
  const r = repo();
  r.commit({
    "coupon.ts":
      "const enabled=true; if(!enabled) throw Error('startup'); export const valid = (h:number)=>h<=18",
  });
  const result = await check(r.root, configSchema.parse(simple));
  expect(result.mutation?.summary).toMatchObject({
    invalid: 1,
    detected: 0,
    survived: 1,
    denominator: 1,
  });
  expect(result.exitCode).toBe(2);
});

it("does not credit a different dynamically registered test as a kill", async () => {
  const r = repo();
  r.commit({
    "coupon.ts": "export const valid=(x:number)=>x<=18;",
    "switch.test.ts": `import {test} from 'node:test';
 import assert from 'node:assert/strict';
 import {valid} from './coupon.ts';
 test(valid(18)?"one":"another",()=>assert.equal(valid(18),true));`,
  });
  const report = await check(
    r.root,
    configSchema.parse({ version: 1, suite: { runner: "node" }, limits: { repetitions: 2 } }),
  );
  expect(report.mutation?.summary).toMatchObject({ denominator: 0, detected: 0, invalid: 1 });
  expect(report.mutation?.results[0]?.reason).toContain("discovery");
  expect(report.exitCode).toBe(2);
});
