import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { check } from "../../src/engine.js";
import { replay } from "../../src/replay.js";
import { persist, readReport, reportFile } from "../../src/report.js";
import { repo } from "../repository.js";

const config = configSchema.parse({
  version: 1,
  profile: "quick",
  dependencies: "none",
  limits: { repetitions: 2 },
  cases: [
    {
      id: "C1",
      module: "valid.ts",
      export: "valid",
      args: [18],
      expected: true,
      control: { args: [19], expected: false },
      criterion: "Accept through 18.",
    },
  ],
});
function project() {
  const r = repo();
  r.commit({ "valid.ts": "export const valid=(x:number)=>x<18" });
  r.commit({ "valid.ts": "export const valid=(x:number)=>x<=18" });
  return r;
}
it("replays a pinned case without evaluating saved argv or consulting a provider", async () => {
  const r = project();
  const report = await check(r.root, config);
  expect(report).toMatchObject({
    exitCode: 0,
    status: "completed",
    cases: [{ verdict: "verified-fix" }],
  });
  persist(r.root, report, config);
  expect(readReport(r.root)).toEqual(report);
  const file = join(r.root, ".missedcase", "runs", report.id, reportFile);
  for (const patch of [
    { status: "failed", exitCode: 1 },
    { exitCode: 2 },
    { reproducibility: "unstable" },
    { budget: { ...report.budget, pending: ["unfinished"] } },
  ] satisfies Partial<typeof report>[]) {
    const edited = { ...report, ...patch };
    writeFileSync(file, JSON.stringify(edited));
    expect(() => readReport(r.root, report.id)).toThrow(/fingerprint/);
    expect(() => persist(r.root, edited, config)).toThrow(/identity/);
  }
  const attempt = report.attempts[0];
  if (!attempt) throw new Error("Expected an assertion");
  attempt.argv = ["node", "-e", "require('fs').writeFileSync('should-not-exist','')"];
  writeFileSync(file, JSON.stringify(report));
  const again = await replay(r.root, config, report.id);
  expect(again.id).toBe(report.id);
  expect(again.budget.modelCalls).toBe(0);
  expect(existsSync(join(r.root, "should-not-exist"))).toBe(false);
  expect(again.attempts[0]?.argv).not.toEqual(attempt.argv);
  await expect(replay(r.root, { ...config, seed: 99 }, report.id)).rejects.toThrow(/fingerprint/);
  report.cases[0]?.after.pop();
  writeFileSync(file, JSON.stringify(report));
  expect(() => readReport(r.root, report.id)).toThrow(/fingerprint/);
  expect(() => readReport(r.root, "../../example")).toThrow(/run ID/);
});

it("detects drift on a working snapshot and leaves the worktree untouched", async () => {
  const r = project();
  r.put("valid.ts", "export const valid=(x:number)=>x<18");
  const report = await check(r.root, config, { worktree: true });
  expect(report.exitCode).toBe(1);
  expect(report.cases[0]?.verdict).toBe("regression");
  persist(r.root, report, config);
  expect((await replay(r.root, config, report.id)).id).toBe(report.id);
  r.put("valid.ts", "export const valid=()=>true");
  await expect(replay(r.root, config, report.id)).rejects.toThrow(/inputs differ/);
});

it("stops rather than certifying a result after a small process budget", async () => {
  const r = project();
  const report = await check(r.root, config, { limits: { maxProcesses: 1 } });
  expect(report).toMatchObject({
    budget: { partial: true, processes: 1 },
    exitCode: 2,
    reproducibility: "incomplete",
  });
  expect(report.budget.pending.length).toBeGreaterThan(0);
});

it("rechecks only concrete generated failures on replay and keeps opt-in roles private", async () => {
  const r = project();
  const config = configSchema.parse({
    version: 1,
    agents: {
      consent: true,
      participants: [{ role: "verifier", model: "local-verifier", version: "1", phase: "test" }],
    },
    properties: [
      {
        id: "P1",
        criterion: "The test expects strict expiry",
        module: "valid.ts",
        export: "valid",
        generators: [{ kind: "integer", min: 17, max: 18 }],
        checks: [{ kind: "comparison", arg: 0, op: "<", bound: 18 }],
      },
    ],
  });
  const result = await check(r.root, config);
  expect(result.properties[0]?.verdict).toBe("violation");
  persist(r.root, result, config);
  expect(existsSync(join(r.root, ".missedcase", "agents", `${result.id}.json`))).toBe(true);
  expect(JSON.stringify(result)).not.toContain("local-verifier");
  expect((await replay(r.root, config, result.id)).budget.iterations).toBe(0);
});

it("retains per-property iteration budgets when replay skips an earlier generator", async () => {
  const r = project();
  const generator = {
    module: "valid.ts",
    export: "valid",
    generators: [{ kind: "integer", min: 17, max: 18 }],
  };
  const cfg = configSchema.parse({
    version: 1,
    limits: { maxIterations: 20, repetitions: 2 },
    properties: [
      {
        ...generator,
        id: "P1",
        criterion: "Strict",
        checks: [{ kind: "comparison", arg: 0, op: "<", bound: 18 }],
      },
      {
        ...generator,
        id: "P2",
        criterion: "Inclusive",
        checks: [{ kind: "comparison", arg: 0, op: "<=", bound: 18 }],
      },
    ],
  });
  const original = await check(r.root, cfg);
  expect(original.properties.map((p) => p.verdict)).toEqual(["violation", "passed"]);
  persist(r.root, original, cfg);
  const again = await replay(r.root, cfg, original.id);
  expect(again.budget.iterations).toBe(original.properties[1]?.result?.iterations);
  expect(again.id).toBe(original.id);
});
it("uses the same field normalization at comparison, repeat and replay time", async () => {
  const r = repo();
  r.commit({ "valid.js": "exports.check = value => ({value,pid:process.pid});" });
  const input = {
    id: "N",
    criterion: "Keep the input",
    module: "valid.js",
    export: "check",
    args: [1],
    expected: { value: 1 },
    control: { args: [2], expected: { value: 2 } },
    ignoreFields: ["pid"],
  };
  const compare = await check(
    r.root,
    configSchema.parse({
      version: 1,
      cases: [{ ...input, intent: "compare", expected: undefined }],
    }),
  );
  expect(compare.exitCode).toBe(2);
  r.commit({ "readme.md": "metadata" });
  const cfg = configSchema.parse({ version: 1, limits: { repetitions: 2 }, cases: [input] });
  const report = await check(r.root, cfg);
  expect(report.cases[0]?.verdict).toBe("passed-both");
  expect(report.cases[0]?.after[0]?.actual).toEqual({ value: 1 });
  persist(r.root, report, cfg);
  expect((await replay(r.root, cfg, report.id)).id).toBe(report.id);
});
