import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { check } from "../../src/engine.js";
import { replay } from "../../src/replay.js";
import { persist } from "../../src/report.js";
import { htmlReport, junit, markdown, terminal } from "../../src/reporters.js";
import { repo } from "../repository.js";

function fixture() {
  const r = repo();
  const a = "src/a.js",
    pay = "src/pay.js";
  r.commit({
    [a]: "export const ok=n=>n>0",
    [pay]: "export const ok=n=>n>0",
    "src/static.js": "export const x=1",
  });
  r.commit({ [a]: "export const ok=n=>n>=0", [pay]: "export const ok=n=>n>=0" });
  const config = configSchema.parse({
    version: 1,
    minScore: 50,
    limits: { repetitions: 2 },
    suite: {
      runner: "probe",
      tests: [
        { id: "A", module: a, export: "ok", args: [0], expected: true },
        { id: "B", module: pay, export: "ok", args: [2], expected: true },
      ],
    },
    fileThresholds: [
      { pattern: "src/*.js", minScore: 0 },
      { pattern: pay, minScore: 100 },
    ],
  });
  return { root: r.root, config, pay };
}
it("fails a protected file despite a passing aggregate, and replays the decision", async () => {
  const { root, config, pay } = fixture();
  const result = await check(root, config, { diff: true });
  expect(result.mutation?.summary.score).toBe(50);
  expect(result.exitCode).toBe(1);
  expect(result.mutation?.files).toMatchObject([
    { status: "passed" },
    { file: pay, minScore: 100, status: "failed", score: 0 },
  ]);
  for (const render of [terminal, markdown, junit, htmlReport])
    expect(render(result)).toContain(pay);
  expect(junit(result)).toContain('name="threshold/src/pay.js"><failure');
  persist(root, result, config);
  expect((await replay(root, config, result.id)).id).toBe(result.id);
});
it("prioritizes protected files, enforces a survivor cap and flags missing evidence", async () => {
  const { root, config, pay } = fixture();
  config.minScore = 0;
  config.fileThresholds = [{ pattern: pay, minScore: 0, maxSurvivors: 0 }];
  const capped = await check(root, config, { diff: true, limits: { maxMutants: 1 } });
  expect(capped.mutation?.results[0]?.candidate.file).toBe(pay);
  expect(capped.exitCode).toBe(1);
  expect((await check(root, config, { profile: "local" })).exitCode).toBe(2);
  config.fileThresholds = [{ pattern: "src/static.js", minScore: 90 }];
  const empty = await check(root, config);
  expect(empty.mutation?.files?.[0]).toMatchObject({ score: null, status: "incomplete" });
  expect(empty.exitCode).toBe(2);
  const outside = await check(root, config, { diff: true });
  expect(outside.mutation?.files).toEqual([]);
  expect(outside.exitCode).toBe(0);
});
it("does not pass partially sampled files or invalid rules", async () => {
  const { root, config } = fixture();
  config.minScore = 0;
  const partial = await check(root, config, { diff: true, limits: { maxMutants: 1 } });
  expect(partial.mutation?.files?.[1]?.status).toBe("incomplete");
  expect(partial.exitCode).toBe(2);
  for (const rule of [
    { pattern: "../other", minScore: 1 },
    { pattern: "*", minScore: 101 },
    { pattern: "*", minScore: 0, maxSurvivors: -1 },
  ])
    expect(configSchema.safeParse({ ...config, fileThresholds: [rule] }).success).toBe(false);
});

it("spreads a small budget over protected files before revisiting the first", async () => {
  const { root, config, pay } = fixture();
  const fs = await import("node:fs");
  const { join } = await import("node:path");
  fs.writeFileSync(join(root, "src/a.js"), "export const ok=n=>n>=0 && n<5");
  config.minScore = 0;
  config.fileThresholds = [{ pattern: "src/*.js", minScore: 0 }];
  const result = await check(root, config, { worktree: true, limits: { maxMutants: 2 } });
  expect(result.mutation?.results.map((r) => r.candidate.file)).toEqual(["src/a.js", pay]);
  expect(result.mutation?.files?.[0]?.status).toBe("incomplete");
});
