import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { regressions } from "../../src/regressions.js";
import { repo } from "../repository.js";

const suite = (n: number) => `import {ok} from './a.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
test('accept',()=>assert.equal(ok(${n}),true))`;
const config = configSchema.parse({
  version: 1,
  suite: { runner: "node" },
  minScore: 100,
  limits: { repetitions: 2 },
});
function setup(n: number) {
  const r = repo();
  r.commit({ "a.mjs": "export const ok=n=>n>=18", "a.test.mjs": suite(n) });
  r.git("checkout", "-qb", "feature");
  return r;
}
it("blocks newly surviving mutations on a test-only branch", async () => {
  const r = setup(18);
  r.commit({ "a.test.mjs": suite(19) });
  const result = await regressions(r.root, config, "main");
  expect(result).toMatchObject({
    exitCode: 1,
    compared: 1,
    incomplete: false,
    losses: [{ file: "a.mjs", from: ">=", to: ">" }],
  });
  expect(result.before.testSha256).not.toBe(result.after.testSha256);
});
it("allows existing survivors and restored detection independently of minScore", async () => {
  const r = setup(19);
  r.commit({ "a.test.mjs": suite(20) });
  expect(await regressions(r.root, config, "main")).toMatchObject({ exitCode: 0, existing: 1 });
  r.commit({ "a.test.mjs": suite(18) });
  expect(await regressions(r.root, config, "main")).toMatchObject({ exitCode: 0, gained: 1 });
});
it("does not guess across changed source or disabled mutations", async () => {
  const r = setup(18);
  r.commit({ "a.mjs": "export const ok=n=>n>=16" });
  expect(await regressions(r.root, config, "main")).toMatchObject({ exitCode: 2, compared: 0 });
  expect(await regressions(r.root, { ...config, profile: "local" }, "main")).toMatchObject({
    exitCode: 2,
  });
});
