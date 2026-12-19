import { expect, it } from "vitest";
import { baseline } from "../../src/baseline.js";
import { Budget, limitsFor } from "../../src/budget.js";
import { configSchema } from "../../src/config.js";
import { explore } from "../../src/exploration.js";
import { snapshots } from "../../src/git.js";
import { Session } from "../../src/session.js";
import { repo } from "../repository.js";

it("demonstrates a missed boundary, saves a shrunk property and checks it without generating", async () => {
  const r = repo();
  r.commit({ "coupon.js": "exports.accept = x => x < 18" });
  const target = { module: "coupon.js", export: "accept" };
  const config = configSchema.parse({
    version: 1,
    suite: {
      runner: "probe",
      tests: [
        { ...target, id: "early", args: [17], expected: true },
        { ...target, id: "late", args: [19], expected: false },
      ],
    },
    properties: [
      {
        ...target,
        id: "P1",
        criterion: "Accept through 18",
        generators: [{ kind: "integer", min: 17, max: 18 }],
        checks: [{ kind: "comparison", arg: 0, op: "<=", bound: 18 }],
      },
    ],
  });
  const s = new Session(
    snapshots(r.root, { worktree: false }),
    config,
    new Budget(limitsFor("quick")),
  );
  expect((await baseline(s))?.status).toBe("passed");
  const checks = await explore(s, "quick");
  expect(checks[0]).toMatchObject({
    verdict: "violation",
    result: { counterexample: [18] },
    repeats: ["failed", "failed", "failed"],
  });
  const replay = new Session(s.pair, config, new Budget(limitsFor("local")));
  const again = await explore(replay, "local", checks);
  expect(again[0]?.verdict).toBe("violation");
  expect(replay.budget.iterations).toBe(0);
  expect(replay.attempts.map((a) => a.phase)).toEqual(["P1/example", "P1/example", "P1/example"]);
  expect((await explore(replay, "local"))[0]?.verdict).toBe("skipped");
});

it("marks discarded inputs and time limits as incomplete evidence", async () => {
  const r = repo();
  r.commit({ "n.js": "exports.n = x => x" });
  const config = configSchema.parse({
    version: 1,
    properties: [
      {
        module: "n.js",
        export: "n",
        id: "P1",
        criterion: "Use valid inputs",
        generators: [{ kind: "integer", min: -100, max: -1 }],
        preconditions: [{ arg: 0, min: 0 }],
        checks: [{ kind: "integer" }],
      },
    ],
  });
  const s = new Session(
    snapshots(r.root, { worktree: false }),
    config,
    new Budget(limitsFor("quick", { maxIterations: 10 })),
  );
  const results = await explore(s, "quick");
  expect(results[0]).toMatchObject({
    verdict: "inconclusive",
    result: { accepted: 0, discarded: 10 },
  });
  expect((await explore(s, "quick"))[0]?.verdict).toBe("inconclusive");
  expect(s.budget.summary().partial).toBe(true);
});
