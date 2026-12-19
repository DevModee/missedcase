import { describe, expect, test } from "vitest";
import { z } from "zod";
import {
  checkExample,
  propertyResultSchema,
  propertySchema,
  runProperty,
} from "../../src/properties.js";

const percent = { kind: "integer", min: 0, max: 100 };
const discount = propertySchema.parse({
  id: "P1",
  criterion: "Totals stay between zero and the original price.",
  module: "src/price.ts",
  export: "discount",
  generators: [{ kind: "integer", min: -1, max: 200 }, percent],
  preconditions: [{ arg: 0, min: 0 }],
  checks: [{ kind: "integer" }, { kind: "range", min: 0, max: { arg: 0 } }],
});
const sort = propertySchema.parse({
  id: "P2",
  criterion: "Sorting keeps each number, including duplicates.",
  module: "src/order.mjs",
  export: "default",
  generators: [{ kind: "integers", min: -20, max: 20 }],
  checks: [{ kind: "ascending" }, { kind: "permutation", arg: 0 }, { kind: "idempotent" }],
});
const limited = propertySchema.parse({
  ...discount,
  generators: [percent],
  preconditions: [],
  checks: [{ kind: "range", min: 0, max: 3 }],
});

describe("Generated contracts", () => {
  test("applies preconditions before the target and checks dynamic bounds", async () => {
    let calls = 0;
    const target = async (price: unknown, pct: unknown) => {
      calls++;
      return Math.floor((Number(price) * (100 - Number(pct))) / 100);
    };
    expect(await checkExample(discount, target, [-1, 10])).toBe("discarded");
    expect(await checkExample(discount, target, [10, 101])).toBe("discarded");
    expect(calls).toBe(0);
    expect(await checkExample(discount, target, [10, 20])).toBe("passed");
    expect(await checkExample(discount, () => 11, [10, 20])).toBe("failed");
    expect(await checkExample(discount, () => 10.5, [10, 20], 1)).toBe("error");
    const result = await runProperty(discount, target, 42, 30);
    expect(result.status).toBe("passed");
    expect(result.accepted + result.discarded).toBe(30);
    expect(result.discardedExamples).toContainEqual([-1, 0]);
    expect(result.accepted).toBe(calls - 1);
  });

  test("does not pass a vacuous property and caps discarded examples", async () => {
    const excluded = propertySchema.parse({ ...discount, preconditions: [{ arg: 0, min: 201 }] });
    const result = await runProperty(
      excluded,
      () => {
        throw new Error("unexpected call");
      },
      10,
      12,
    );
    expect(result).toMatchObject({
      status: "unevaluated",
      accepted: 0,
      discarded: 12,
      iterations: 12,
    });
    expect(result.discardedExamples).toHaveLength(3);
    expect(await runProperty(discount, () => 0, 12, 0)).toMatchObject({
      status: "unevaluated",
      iterations: 0,
    });
  });

  test("retains original inputs when a target mutates its arguments", async () => {
    const inPlace = (xs: unknown) => (xs as number[]).sort((a, b) => a - b);
    const input = [[3, 1, 1]];
    expect(await checkExample(sort, inPlace, input)).toBe("passed");
    expect(input).toEqual([[3, 1, 1]]);
    expect(await checkExample(sort, () => [3, 1, 1], input)).toBe("failed");
    const result = await runProperty(
      sort,
      (xs) => {
        const list = xs as number[];
        list.splice(0, list.length, ...new Set(list.sort((a, b) => a - b)));
        return list;
      },
      15,
      64,
    );
    expect(result).toMatchObject({ status: "failed", failedCheck: 1 });
    expect(result.counterexample?.[0]).toHaveLength(2);
  });

  test("an empty result can satisfy idempotence and still lose data", async () => {
    const weak = propertySchema.parse({ ...sort, checks: [{ kind: "idempotent" }] });
    expect((await runProperty(weak, () => [], 42, 30)).status).toBe("passed");
    const result = await runProperty(sort, () => [], 42, 30);
    expect(result).toMatchObject({ status: "failed", failedCheck: 1, counterexample: [[0]] });
    expect(await checkExample(sort, () => [], [[]])).toBe("passed");
  });

  test("reapplies a unary operation only inside its contract", async () => {
    const spec = propertySchema.parse({
      ...limited,
      checks: [{ kind: "idempotent" }],
    });
    expect(await checkExample(spec, (n) => Math.min(Number(n), 20), [35])).toBe("passed");
    expect(await checkExample(spec, (n) => Number(n) + 1, [35])).toBe("failed");
    let calls = 0;
    expect(
      await checkExample(spec, () => {
        calls++;
        return -1;
      }, [35]),
    ).toBe("error");
    expect(calls).toBe(1);
  });

  test("exposes an inclusive comparison boundary in both arguments", async () => {
    const coupon = propertySchema.parse({
      ...discount,
      generators: [percent, percent],
      preconditions: [],
      checks: [{ kind: "comparison", arg: 0, op: "<=", bound: { arg: 1 } }],
    });
    const strict = (at: unknown, end: unknown) => Number(at) < Number(end);
    expect(await runProperty(coupon, strict, 42, 10)).toMatchObject({
      status: "failed",
      counterexample: [0, 0],
      failedCheck: 0,
    });
    expect((await runProperty(coupon, (x, y) => Number(x) <= Number(y), 42, 50)).status).toBe(
      "passed",
    );
  });

  test("combines string and boolean generators and samples beyond the initial edges", async () => {
    const pair = propertySchema.parse({
      ...limited,
      generators: [{ kind: "string" }, { kind: "boolean" }],
      checks: [{ kind: "equals", arg: 0 }],
    });
    const samples: unknown[][] = [];
    const target = (s: unknown, b: unknown) => {
      samples.push([s, b]);
      return s;
    };
    expect((await runProperty(pair, target, 20, 30)).status).toBe("passed");
    expect(samples[0]).toEqual(["", false]);
    expect(samples[1]).toEqual(["x".repeat(16), true]);
    expect(new Set(samples.map((s) => s[0])).size).toBeGreaterThan(3);
  });
});

describe("Counterexample evidence", () => {
  test("shrinks, records seed, path and version, and replays a concrete case directly", async () => {
    const identity = (n: unknown) => n;
    const result = await runProperty(limited, identity, 42, 50);
    expect(propertyResultSchema.parse(JSON.parse(JSON.stringify(result)))).toEqual(result);
    expect(propertyResultSchema.safeParse({ ...result, counterexample: null }).success).toBe(false);
    expect(propertyResultSchema.safeParse({ ...result, accepted: 0 }).success).toBe(false);
    expect(result).toMatchObject({
      status: "failed",
      seed: 42,
      counterexample: [4],
      failedCheck: 0,
      shrinkInterrupted: false,
    });
    expect(result.fastCheckVersion).toMatch(/^5\./);
    expect(result.shrinks).toBeGreaterThan(0);
    expect(result.shrinkPath).toMatch(/^\d+(:\d+)+$/);
    expect(await runProperty(limited, identity, 42, 50)).toEqual(result);
    const observed: unknown[] = [];
    expect(
      await checkExample(
        limited,
        (n) => {
          observed.push(n);
          return n;
        },
        result.counterexample ?? [],
        result.failedCheck,
      ),
    ).toBe("failed");
    expect(observed).toEqual([4]);
  });

  test("stops within a small budget even while shrinking", async () => {
    let calls = 0;
    const result = await runProperty(
      limited,
      (n) => {
        calls++;
        return n;
      },
      42,
      2,
    );
    expect(calls).toBe(2);
    expect(result).toMatchObject({
      status: "failed",
      counterexample: [100],
      iterations: 2,
      shrinkInterrupted: true,
    });
    await expect(runProperty(limited, () => 0, 42, Infinity)).rejects.toThrow(RangeError);
  });

  test("does not shrink a violation into another failed assertion", async () => {
    const spec = propertySchema.parse({
      ...limited,
      checks: [{ kind: "integer" }, ...limited.checks],
    });
    const change = (n: unknown) => (n === 100 ? 100 : 1.5);
    const result = await runProperty(spec, (n) => (n === 0 ? 0 : change(n)), 42, 40);
    expect(result).toMatchObject({ status: "failed", counterexample: [100], failedCheck: 1 });
    expect(await checkExample(spec, () => 1.5, [100], result.failedCheck)).toBe("error");
  });

  test("keeps exceptions separate from assertion evidence, including during shrinking", async () => {
    for (const crash of [0, 50]) {
      const result = await runProperty(
        limited,
        async (n) => {
          if (n === crash) throw new Error("private runtime message");
          return n;
        },
        42,
        50,
      );
      expect(result).toMatchObject({
        status: "error",
        counterexample: null,
        failedCheck: null,
        shrinkPath: null,
      });
      expect(JSON.stringify(result)).not.toContain("private runtime message");
    }
  });
});

test("exports closed JSON schemas and rejects inconsistent contracts", () => {
  expect(z.toJSONSchema(propertySchema).additionalProperties).toBe(false);
  expect(z.toJSONSchema(propertyResultSchema).additionalProperties).toBe(false);
  for (const invalid of [
    { module: "../outside.ts" },
    { module: "node_modules/test.js" },
    { module: "/tmp/example.mjs" },
    { command: "unrecognized" },
    { generators: [{ kind: "integer", min: 10, max: 1 }] },
    { checks: [] },
    { checks: [{ kind: "idempotent" }] },
    { checks: [{ kind: "permutation", arg: 0 }] },
    { checks: [{ kind: "range", min: 0, max: { arg: 2 } }] },
    { preconditions: [{ arg: 0 }] },
    { generators: [{ kind: "string", maxLength: 1_000_000 }] },
  ])
    expect(propertySchema.safeParse({ ...discount, ...invalid }).success).toBe(false);
});
