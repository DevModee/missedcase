import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { check } from "../../src/engine.js";
import { repo } from "../repository.js";

const contract = {
  id: "C1",
  module: "limit.mjs",
  export: "limit",
  criterion: "Valid limit",
  args: [1],
  observe: "RangeError",
  expected: "returned",
  control: { args: [2], expected: "returned" },
};
it.each([
  ["throw new RangeError()", "verified-fix"],
  ["throw new TypeError()", "inconclusive"],
  ["return 1", "passed-both"],
])("checks the exact declared outcome %s", async (op, verdict) => {
  const r = repo();
  r.commit({ "limit.mjs": `export function limit(n){if(n===1){${op}}return n}` });
  r.commit({ "limit.mjs": "export function limit(n){return n}" });
  const cfg = configSchema.parse({ version: 1, cases: [contract], limits: { repetitions: 2 } });
  expect((await check(r.root, cfg)).cases[0]?.verdict).toBe(verdict);
});
it("does not classify import failures as contract exceptions", async () => {
  const r = repo();
  r.commit({ "limit.mjs": "throw new RangeError(); export function limit(n){return n}" });
  r.commit({ "limit.mjs": "export function limit(n){return n}" });
  const cfg = configSchema.parse({ version: 1, cases: [contract], limits: { repetitions: 2 } });
  expect((await check(r.root, cfg)).cases[0]?.verdict).toBe("inconclusive");
});
it("preserves a non-finite numeric category", async () => {
  const r = repo();
  r.commit({ "limit.mjs": "export const limit=n=>n===1?NaN:n" });
  r.commit({ "limit.mjs": "export const limit=n=>n" });
  const cfg = configSchema.parse({
    version: 1,
    cases: [
      {
        ...contract,
        observe: "numberKind",
        expected: "finite",
        control: { args: [2], expected: "finite" },
      },
    ],
    limits: { repetitions: 2 },
  });
  const result = (await check(r.root, cfg)).cases[0];
  expect(result?.before[0]?.actual).toBe("NaN");
  expect(result?.verdict).toBe("verified-fix");
});
