import { expect, it } from "vitest";
import { agrees, decide, directSchema } from "../../src/contracts.js";

it("separates observations from the decision of whether behavior is correct", () => {
  expect(decide("failed", "passed", "verify", false)).toBe("verified-fix");
  expect(decide("passed", "failed", "verify", false)).toBe("regression");
  expect(decide("failed", "failed", "verify", true)).toBe("persistent-failure");
  expect(decide("passed", "passed", "verify", true)).toBe("passed-both");
  expect(decide("passed", "passed", "compare", false)).toBe("difference");
  expect(decide("failed", "passed", "intentional", false)).toBe("intentional-change");
  expect(decide("failed", "failed", "intentional", false)).toBe("persistent-failure");
  expect(decide("failed", "passed", "verify", false, true)).toBe("flaky");
  for (const invalid of ["timeout", "error", "missing", "skipped"] as const)
    expect(decide(invalid, "passed", "verify", false)).toBe("inconclusive");
});
it("compares only explicitly selected fields and rejects empty oracles", () => {
  expect(agrees({ id: "a", n: 1 }, { n: 1, id: "b" }, ["id"])).toBe(true);
  expect(agrees({ id: "a", n: 2 }, { n: 1, id: "b" }, ["id"])).toBe(false);
  const c = {
    id: "C1",
    module: "a.ts",
    export: "read",
    args: [],
    control: { args: [1], expected: 1 },
  };
  expect(directSchema.safeParse(c).success).toBe(false);
  expect(directSchema.safeParse({ ...c, intent: "compare" }).success).toBe(true);
  expect(
    directSchema.safeParse({
      ...c,
      criterion: "returns data",
      expected: { id: 1 },
      ignoreFields: ["id"],
    }).success,
  ).toBe(false);
});
