import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { check } from "../../src/engine.js";
import { generate } from "../../src/generate.js";
import { persist } from "../../src/report.js";
import { repo } from "../repository.js";

const file = "src/a #limit.mjs";
const contract = {
  id: "Limit",
  module: file,
  export: "valid",
  args: [18],
  expected: true,
  control: { args: [19], expected: false },
  criterion: 'Accept "18"."); throw new Error(); //',
};

async function fixture(old: string, worktree = false) {
  const r = repo();
  r.commit({ [file]: old });
  const fixed = "export const valid = n => n <= 18;";
  if (worktree) r.put(file, fixed);
  else r.commit({ [file]: fixed });
  const config = configSchema.parse({
    version: 1,
    cases: [contract],
    limits: { repetitions: 2, maxMutants: 0 },
  });
  const report = await check(r.root, config, { worktree });
  persist(r.root, report, config);
  return { ...r, config, id: report.id };
}

it("proves the rendered test on both revisions and prints portable Node source without writing it", async () => {
  const r = await fixture("export const valid = n => n < 18;");
  const result = await generate(r.root, r.config, r.id, "Limit");
  expect(result.repetitions).toBe(2);
  expect(result.source).toContain('from "./src/a%20%23limit.mjs"');
  expect(existsSync(join(r.root, result.file))).toBe(false);
  r.put(result.file, result.source);
  execFileSync(process.execPath, ["--test", result.file], { cwd: r.root });
  await expect(generate(r.root, { ...r.config, seed: 2 }, r.id)).rejects.toThrow(
    /Configuration changed/,
  );
  await expect(generate(r.root, r.config, r.id, "unknown")).rejects.toThrow(/verified export/);
});

it("withholds a test when the actual Node runner passes on the old code", async () => {
  const r = await fixture(
    "export const valid = n => process.env.NODE_TEST_CONTEXT ? n <= 18 : n < 18;",
  );
  await expect(generate(r.root, r.config, r.id)).rejects.toThrow(/Generated test expected failed/);
});

it("rejects a changed worktree before executing the test", async () => {
  const r = await fixture("export const valid = n => n < 18;", true);
  r.put(file, "export const valid = () => false;");
  await expect(generate(r.root, r.config, r.id)).rejects.toThrow(/inputs changed/);
});
