import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { metamorphic } from "../../src/metamorphic.js";

const reverse = { args: [[250, 100]], transform: { kind: "reverse", arg: 0 }, expect: "same" };
const duplicate = {
  args: [[250, 100]],
  transform: { kind: "duplicate", arg: 0 },
  expect: "double",
};
const plan = {
  version: 1,
  module: "cart.mjs",
  export: "subtotal",
  criterion: "Order has no effect on the subtotal and repeating a cart doubles it.",
  cases: [reverse, duplicate],
};
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "relations-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return (body: string, input: unknown = plan) => {
    writeFileSync(join(root, "cart.mjs"), body);
    writeFileSync(join(root, "relations.json"), JSON.stringify(input));
    return metamorphic(root, "relations.json");
  };
}

it("exposes an order-dependent subtotal and independently rechecks the repair without Git", async () => {
  const run = fixture();
  const broken = await run("export const subtotal=prices=>prices[0]*prices.length");
  expect(broken).toMatchObject({
    exitCode: 1,
    checked: 2,
    total: 2,
    findings: [{ ...reverse, followUp: [[100, 250]], before: 500, after: 200 }],
    budget: { processes: 8 },
  });
  const fixed = await run("let n=0; export const subtotal=prices=>prices.reduce((a,b)=>a+b,0)+n++");
  expect(fixed).toMatchObject({
    exitCode: 0,
    checked: 2,
    findings: [],
    planSha256: broken.planSha256,
  });
  expect(fixed.moduleSha256).not.toBe(broken.moduleSha256);
}, 30000);

it("checks monotonicity, commutativity and sensitivity to a replaced argument", async () => {
  const run = fixture();
  const cases = [
    { args: [4, 3], transform: { kind: "increase", arg: 0, by: 2 }, expect: "nondecreasing" },
    { args: [4, 3], transform: { kind: "increase", arg: 1, by: 2 }, expect: "nonincreasing" },
    { args: [4, 3], transform: { kind: "swap", arg: 0, other: 1 }, expect: "same" },
    { args: [4, 3], transform: { kind: "replace", arg: 0, value: 9 }, expect: "different" },
  ];
  expect(await run("export const subtotal=(a,b)=>a-b", { ...plan, cases })).toMatchObject({
    checked: 4,
    findings: [{ ...cases[2], followUp: [3, 4], before: 1, after: -1 }],
  });
}, 30000);

it("stops before comparing unstable observations", async () => {
  expect(await fixture()("export const subtotal=()=>process.pid")).toMatchObject({
    exitCode: 2,
    checked: 0,
    pending: reverse,
    incomplete: expect.stringContaining("disagreed"),
    findings: [],
    budget: { processes: 2 },
  });
});

it("rejects unchanged, unsafe and out-of-domain transformations before loading the module", async () => {
  const run = fixture();
  for (const row of [
    { ...reverse, args: [[1, 1]] },
    { ...duplicate, args: [[]] },
    { ...reverse, args: [1] },
    { ...reverse, args: [-0], transform: { kind: "replace", arg: 0, value: 0 } },
    { ...reverse, transform: { kind: "swap", arg: 0, other: 1 } },
    { ...reverse, args: [Number.MAX_SAFE_INTEGER], transform: { kind: "increase", arg: 0, by: 1 } },
  ])
    await expect(run("", { ...plan, cases: [reverse, row] })).rejects.toThrow(/case 2/i);
  await expect(run("", { ...plan, cases: Array(33).fill(reverse) })).rejects.toThrow("1 to 32");
  await expect(run("", { ...plan, module: "../private.mjs" })).rejects.toThrow("Invalid relations");
  await expect(
    run("", { ...plan, cases: [{ ...reverse, args: [{ password: "synthetic" }] }] }),
  ).rejects.toThrow("private data");
});

it("keeps confirmed violations if a later follow-up throws and treats incompatible outputs as inconclusive", async () => {
  const run = fixture();
  expect(
    await run("export function subtotal(p){ if(p.length>2) throw Error();return p[0] }"),
  ).toMatchObject({
    exitCode: 1,
    checked: 1,
    incomplete: expect.any(String),
    pending: duplicate,
    findings: [{ ...reverse }],
  });
  expect(await run("export const subtotal=()=>null")).toMatchObject({
    exitCode: 2,
    checked: 1,
    pending: duplicate,
    findings: [],
  });
}, 30000);
