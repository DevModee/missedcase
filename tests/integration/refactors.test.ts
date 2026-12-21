import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { edits } from "../../src/refactor-edits.js";
import { refactors } from "../../src/refactors.js";
import { repo } from "../repository.js";

const settings = {
  version: 1,
  dependencies: "none",
  suite: { runner: "node" },
  limits: { repetitions: 2 },
  cases: [
    {
      id: "fee",
      criterion: "Paid orders ship free",
      module: "ship.mjs",
      export: "fee",
      args: [true],
      expected: 0,
      control: { args: [false], expected: 5 },
    },
  ],
};
const config = configSchema.parse(settings);
const imports = `import {fee} from "./ship.mjs";
import assert from "node:assert/strict";
import test from "node:test";`;
const behavior = `${imports}
test("fee",()=>assert.equal(fee(false),5));`;
const source = "export function fee(paid){if(paid){return 0;}else{return 5;}}";
it("isolates an assertion coupled to source form while the public example still passes", () => {
  const r = repo();
  r.commit({
    "missedcase.json": JSON.stringify(settings),
    "ship.mjs": source,
    "behavior.test.mjs": behavior,
    "shape.test.mjs": `${imports}
 test("shape",()=>assert.ok(fee.toString().includes("else")))`,
  });
  const res = spawnSync(process.execPath, [resolve("dist/cli.js"), "refactors", "--json"], {
    cwd: r.root,
    encoding: "utf8",
    windowsHide: true,
  });
  expect(res.status, res.stderr + res.stdout).toBe(1);
  const report = JSON.parse(res.stdout);
  expect(report).toMatchObject({
    findings: 1,
    incomplete: false,
    rows: [
      { testFile: "shape.test.mjs", kind: "conditional-return", samples: 2, status: "review" },
    ],
  });
  expect(res.stdout).not.toContain("fee.toString");
  expect(r.git("status", "--porcelain")).toBe("");
});
it("keeps the old tests when a real refactor removes an internal call", async () => {
  const r = repo();
  const base = r.commit({
    "ship.mjs": `export const policy={price:()=>5}; export function fee(paid){return paid?0:policy.price()}`,
    "spy.test.mjs": `${imports}
 import {policy} from "./ship.mjs";
 test("delegates",t=>{const spy=t.mock.method(policy,"price");assert.equal(fee(false),5);assert.equal(spy.mock.callCount(),1)})`,
  });
  r.commit({
    "ship.mjs": `export const policy={price:()=>5}; ${source}`,
    "spy.test.mjs": behavior,
  });
  expect(await refactors(r.root, config, { base })).toMatchObject({
    exitCode: 1,
    rows: [{ kind: "revision", status: "review", testFile: "spy.test.mjs" }],
  });
});
it("distinguishes changed outputs on extra domain inputs from brittle assertions", async () => {
  const r = repo();
  const base = r.commit({ "ship.mjs": source, "behavior.test.mjs": behavior });
  r.put("ship.mjs", "export const fee=paid=>paid===null?7:paid?0:5");
  const extended = configSchema.parse({
    ...settings,
    domains: [{ case: "fee", inputs: [[true], [null]], justification: "Legacy clients send null" }],
  });
  expect(await refactors(r.root, extended, { base, worktree: true })).toMatchObject({
    exitCode: 2,
    findings: 0,
    rows: [{ status: "output-changed", samples: 3 }],
  });
});
it("keeps a behavioral assertion stable and respects process limits", async () => {
  const r = repo();
  r.commit({ "ship.mjs": "export const fee=paid=>paid?0:5", "behavior.test.mjs": behavior });
  expect(await refactors(r.root, config)).toMatchObject({
    exitCode: 0,
    rows: [{ kind: "expand-arrow", status: "stable" }],
  });
  expect(await refactors(r.root, config, { limits: { maxProcesses: 3 } })).toMatchObject({
    exitCode: 2,
    findings: 0,
    budget: { partial: true },
  });
});
it("rejects unexpected import failures, discovery changes and missing evidence", async () => {
  const r = repo();
  const base = r.commit({
    "ship.mjs": source,
    "behavior.test.mjs": `${imports}
 if(fee.toString().includes("else"))test("optional",()=>assert.ok(true));
 test("always",()=>assert.equal(fee(false),5))`,
  });
  expect(await refactors(r.root, config)).toMatchObject({
    exitCode: 2,
    findings: 0,
    rows: [{ status: "inconclusive" }],
  });
  r.put("ship.mjs", `import './absent.mjs';${source}`);
  expect(await refactors(r.root, config, { base, worktree: true })).toMatchObject({
    exitCode: 2,
    findings: 0,
  });
  await expect(refactors(r.root, { ...config, cases: [] })).rejects.toThrow("direct verification");
});
it("limits rewrites to contracted exports and skips side effects outside returns", () => {
  const program = `export function fee(a){return a?0:5}
 function local(a){return a?0:5}
 export function other(a){return a?1:0}
 export function busy(a){if(a){run();return 0}else{return 5}}`;
  expect(edits("a.ts", program, new Set(["fee", "local", "busy"]))).toMatchObject([
    { target: "fee", kind: "expand-conditional", line: 1 },
  ]);
});
it("limits generated rewrites to edited lines in a working copy", async () => {
  const r = repo();
  const original =
    "export function fee(paid){\nif(paid){return 0;}else{return 5;}\n}\nexport const extra=x=>x+1;";
  r.commit({ "ship.mjs": original, "behavior.test.mjs": behavior });
  r.put("ship.mjs", original.replace("return 5", "return 2+3"));
  const extended = configSchema.parse({
    ...settings,
    cases: [
      ...settings.cases,
      {
        id: "extra",
        criterion: "increment",
        module: "ship.mjs",
        export: "extra",
        args: [1],
        expected: 2,
        control: { args: [2], expected: 3 },
      },
    ],
  });
  const report = await refactors(r.root, extended, { diff: true, worktree: true });
  expect(report.mode).toBe("generated-diff");
  expect(report.rows).toMatchObject([{ target: "fee", line: 2, status: "stable" }]);
});
