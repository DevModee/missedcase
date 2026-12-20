import { expect, it } from "vitest";
import { configSchema, init } from "../../src/config.js";
import { check } from "../../src/engine.js";
import { snapshots } from "../../src/git.js";
import { repo } from "../repository.js";

it("detects Jest and verifies a regression on the real local Jest runner", async () => {
  const r = repo();
  r.commit({
    "package.json": JSON.stringify({ devDependencies: { jest: "30" } }),
    "discount.js": "module.exports=n=>n>100",
  });
  r.commit({
    "discount.js": "module.exports=n=>n>=100",
    "discount.test.js": "test('boundary',()=>expect(require('./discount')(100)).toBe(true))",
    "control.test.js": "test('ordinary',()=>expect(require('./discount')(99)).toBe(false))",
  });
  const initial = init(r.root);
  expect(initial.suite.runner).toBe("jest");
  expect(configSchema.safeParse({ ...initial, dependencies: "none" }).success).toBe(false);
  const config = configSchema.parse({
    ...initial,
    limits: { maxMutants: 0, repetitions: 2 },
    cases: [
      {
        id: "C1",
        runner: "jest",
        criterion: "Include exactly 100",
        module: "discount.js",
        test: "discount.test.js",
        assertion: "boundary",
        control: { test: "control.test.js", assertion: "ordinary" },
      },
    ],
  });
  const pair = snapshots(r.root, { worktree: false });
  // Use the project's installed runner while copying only the fixture's Git files.
  pair.root = process.cwd();
  const report = await check(r.root, config, {}, undefined, pair);
  expect(report.cases[0]?.verdict, JSON.stringify(report.cases)).toBe("verified-fix");
  expect(report.baseline?.status).toBe("passed");
  expect(report.environment.jest).toMatch(/^30\./);
  expect(JSON.stringify(report.attempts)).not.toContain("MissedCase fixture");
});

it.each([
  "beforeEach(()=>expect(1).toBe(0));test('x',()=>{})",
  "test('x',()=>{throw Error('setup')})",
])("rejects Jest non-test failures: %s", async (source) => {
  const r = repo();
  r.commit({ "package.json": "{}", "sample.test.js": source });
  const pair = snapshots(r.root, { worktree: false });
  pair.root = process.cwd();
  const report = await check(
    r.root,
    configSchema.parse({
      version: 1,
      suite: { runner: "jest" },
      limits: { maxMutants: 0, repetitions: 2 },
    }),
    {},
    undefined,
    pair,
  );
  expect(report.baseline?.status).toBe("inconclusive");
  expect(report.baseline?.outcomes[0]?.reason).toContain("Unverified failure");
});
