import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { check } from "../../src/engine.js";
import { learn } from "../../src/history.js";
import { candidatesFor } from "../../src/mutation/operators.js";
import { repo } from "../repository.js";

const examples = [
  {
    category: "nullish-default",
    criterion: "Preserve zero when applying a default.",
    source: "(n:number|null) => n ?? 10",
    from: "??",
    to: "||",
    args: [0],
    expected: 0,
    control: { args: [null], expected: 10 },
  },
  {
    category: "boolean-logic",
    criterion: "Require both switches.",
    source: "(a:boolean,b:boolean) => a && b",
    from: "&&",
    to: "||",
    args: [true, false],
    expected: false,
    control: { args: [true, true], expected: true },
  },
  {
    category: "numeric-arithmetic",
    criterion: "Convert seconds to milliseconds.",
    source: "(n:number) => n * 1000",
    from: "*",
    to: "/",
    args: [2],
    expected: 2000,
    control: { args: [0], expected: 0 },
  },
  {
    category: "numeric-rounding",
    criterion: "Round the charge to the nearest cent.",
    source: "(n:number) => Math.round(n)",
    from: "round",
    to: "floor",
    args: [1.6],
    expected: 2,
    control: { args: [1], expected: 1 },
  },
];
it.each(examples)(
  "confirms and reuses $category only on a later commit",
  async ({ category, source, from, to, ...inputs }) => {
    const r = repo();
    const fixed = `export const apply = ${source};`;
    const target = { module: "a.ts", export: "apply" };
    const test = { id: "C", ...inputs, ...target };
    const config = configSchema.parse({
      version: 1,
      extendedOperators: true,
      cases: [test],
      limits: { repetitions: 2, maxMutants: 1 },
    });
    r.commit({ "a.ts": fixed.replace(from, to) });
    const fix = r.commit({ "a.ts": fixed });
    const result = await learn(r.root, config, fix, "C");
    expect(result).toMatchObject({ inverseRepeats: 2, mutation: { from, to } });
    const next = { ...test, module: "b.ts" };
    r.commit({ "b.ts": fixed, "a.ts": `${fixed}\nexport const extra = 1 + 2;` });
    const current = configSchema.parse({
      ...config,
      cases: [next],
      suite: {
        runner: "probe",
        tests: [{ id: "original", module: "b.ts", export: "apply", ...inputs.control }],
      },
    });
    const report = await check(r.root, current, { strategy: "history", diff: true });
    expect(report.mutation?.results[0]).toMatchObject({
      candidate: { file: "b.ts", from, to },
      origin: { id: result.id, fix, category },
    });
    expect(report.mutation?.summary.additional).toBe(1);
  },
  30000,
);

it("does not trust a shadowed Math or mixed default types", () => {
  expect(
    candidatesFor(
      "m.ts",
      "export const f=(Math:{round(x:number):number}, x:number)=> Math.round(x);",
    ),
  ).toEqual([]);
  expect(
    candidatesFor("m.ts", 'export const f=(x:number|null)=> x ?? "oops";')[0]?.operandType,
  ).toBe("unknown");
});
