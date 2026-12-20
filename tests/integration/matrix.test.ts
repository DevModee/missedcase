import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { matrix } from "../../src/matrix.js";

const plan = {
  version: 1,
  module: "shipping.mjs",
  export: "free",
  criterion: "Members receive free shipping from 50 units, excluding express.",
  axes: [[50], [true, false], [false, true]],
  rules: [
    {
      when: [
        { arg: 0, atLeast: 50 },
        { arg: 1, equals: true },
        { arg: 2, equals: false },
      ],
      expected: true,
    },
  ],
  otherwise: false,
};
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "matrix-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return (body: string, input: unknown = plan) => {
    writeFileSync(join(root, "shipping.mjs"), body);
    writeFileSync(join(root, "matrix.json"), JSON.stringify(input));
    return matrix(root, "matrix.json");
  };
}
it("checks independent cross-factor boundaries before the first commit", async () => {
  const run = fixture();
  const broken = await run("export const free=(amount,member,express)=>amount>=50&&member");
  expect(broken).toMatchObject({
    exitCode: 1,
    total: 12,
    checked: 12,
    findings: [
      { args: [50, true, true], expected: false, actual: true },
      { args: [51, true, true], expected: false, actual: true },
    ],
  });
  const repaired = await run(
    "export const free=(amount,member,express)=>amount>=50&&member&&!express",
  );
  expect(repaired).toMatchObject({
    exitCode: 0,
    total: 12,
    checked: 12,
    findings: [],
    planSha256: broken.planSha256,
  });
  expect(repaired.moduleSha256).not.toEqual(broken.moduleSha256);
}, 60000);
it("rejects ambiguous or vacuous rules and excessive expansion before execution", async () => {
  const run = fixture();
  await expect(run("", { ...plan, rules: [...plan.rules, ...plan.rules] })).rejects.toThrow(
    "Overlapping",
  );
  await expect(run("", { ...plan, axes: [[50], [false], [true]] })).rejects.toThrow("Unreachable");
  await expect(run("", { ...plan, axes: [...plan.axes, [1, 2, 3, 4, 5, 6]] })).rejects.toThrow(
    "64 combinations",
  );
  await expect(run("", { ...plan, module: "../private.mjs" })).rejects.toThrow("Invalid matrix");
});
it("treats export errors as inconclusive", async () => {
  const run = fixture();
  expect(await run("export const free=()=>{throw new Error()}")).toMatchObject({
    exitCode: 2,
    checked: 0,
    pending: [50, true, false],
  });
});
