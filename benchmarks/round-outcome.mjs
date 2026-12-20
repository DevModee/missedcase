// Separate, post-selection check. Never fold this into the frozen comparison.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { check } from "../dist/engine.js";
import { configSchema } from "../dist/config.js";

const { cases } = JSON.parse(readFileSync(new URL("./selection.json", import.meta.url), "utf8"));
const row = cases.find(c => c.id === "round-large");
if (!process.argv[2]) throw new Error("Supply a trusted round-to checkout containing the pinned commits.");
const config = configSchema.parse({
  version: 1, dependencies: "none", profile: "local",
  cases: [{
    id: "round-outcome", module: row.module, export: row.export, args: row.args,
    criterion: "Rounding this input must return without a RangeError.",
    observe: "RangeError", expected: "returned",
    control: { args: row.control.args, expected: "returned" }
  }]
});
const report = await check(resolve(process.argv[2]), config, { head: row.head, base: row.base });
const result = report.cases[0];
console.log(JSON.stringify({ base: report.environment.git.base.revision, head: report.environment.git.head.revision,
  verdict: result.verdict, before: result.before.map(r => r.actual), after: result.after.map(r => r.actual) }));
assert.equal(report.environment.git.base.revision, row.base);
assert.equal(result.verdict, "verified-fix");
