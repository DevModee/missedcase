import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = join(import.meta.dirname, "../dist/cli.js");
const cwd = mkdtempSync(join(tmpdir(), "MissedCase coupon "));
const target = { module: "coupon.mjs", export: "accept" };
const config = {
  version: 1, dependencies: "none", seed: 42,
  suite: { runner: "probe", tests: [
    { id: "early", ...target, args: [17], expected: true },
    { id: "late", ...target, args: [19], expected: false },
  ] },
  properties: [{
    id: "hours", ...target, criterion: "Accept through hour 18, inclusive.",
    generators: [{ kind: "integer", min: 0, max: 23 }],
    checks: [{ kind: "comparison", arg: 0, op: "<=", bound: 18 }],
  }],
};
function run(command, args, expected = 0) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", windowsHide: true, timeout: 60000 });
  assert.equal(result.status, expected, result.error?.message ?? (result.stderr + result.stdout));
  return result.stdout;
}
const git = (...args) => run("git", ["-c", "core.hooksPath=none", "-c", "commit.gpgSign=false",
  "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args]);
const check = (args, code) => JSON.parse(run(process.execPath, [cli, "check", "--json", ...args], code));
const show = id => process.stdout.write(run(process.execPath, [cli, "report", id, "--no-color"]));
function commit(op, message) {
  writeFileSync(join(cwd, target.module), `export const accept = hour => hour ${op} 18;\n`);
  writeFileSync(join(cwd, "missedcase.json"), JSON.stringify(config, null, 2));
  git("add", "--", target.module, "missedcase.json");
  git("commit", "-qm", message);
}
try {
  git("init", "--quiet");
  commit("<", "Check coupon expiration");
  console.log("1. The existing tests exercise hours 17 and 19.");
  const before = check(["--max-mutants", "0"], 1);
  assert.equal(before.baseline.status, "passed");
  assert.deepEqual(before.properties[0].result.counterexample, [18]);
  show(before.id);
  config.cases = [{
    id: "C1", ...target, criterion: config.properties[0].criterion,
    args: before.properties[0].result.counterexample, expected: true,
    boundary: "inclusive", control: { args: [19], expected: false },
  }];
  commit("<=", "Accept coupons at the deadline");
  console.log("\n2. Try the discovered input on both revisions, then put the bug back.");
  const fixed = check(["--diff"], 0);
  assert.equal(fixed.cases[0].verdict, "verified-fix");
  assert.equal(fixed.mutation.summary.additional, 1);
  show(fixed.id);
  console.log("\n3. Repeat the saved check.");
  const replay = run(process.execPath, [cli, "replay", fixed.id, "--no-color"]);
  assert.match(replay, /Replay matched/);
  process.stdout.write(replay);
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
}
