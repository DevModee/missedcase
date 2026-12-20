import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { check } from "../../src/engine.js";
import { replay } from "../../src/replay.js";
import { persist } from "../../src/report.js";
import { repo } from "../repository.js";

it("extends the mutation budget from cached evidence and replays without the cache", async () => {
  const r = repo();
  r.commit({ "limit.js": "export const ok=n=>n>=0 && n<5" });
  const config = configSchema.parse({
    version: 1,
    dependencies: "none",
    limits: { repetitions: 2 },
    suite: {
      runner: "probe",
      tests: [{ id: "zero", module: "limit.js", export: "ok", args: [0], expected: true }],
    },
  });
  const first = await check(r.root, config, { incremental: true, limits: { maxMutants: 1 } });
  expect(first.budget.reused).toEqual([]);
  persist(r.root, first, config);
  const next = await check(r.root, config, { incremental: true });
  expect(next.budget.reused).toEqual([first.mutation?.results[0]?.candidate.id]);
  expect(next.mutation?.results.length).toBe(3);
  persist(r.root, next, config);
  const fresh = await replay(r.root, config, next.id);
  expect(fresh.id).toBe(next.id);
  expect(fresh.budget.processes).toBe(next.budget.processes + 2);
  expect((await check(r.root, config, { incremental: true, seed: 55 })).budget.reused).toEqual([]);
  r.commit({ "helper.js": "export const x=1" });
  expect((await check(r.root, config, { incremental: true })).budget.reused).toEqual([]);
  r.put(".missedcase/missedcase-report.json", "invalid");
  expect((await check(r.root, config, { incremental: true })).budget.reused).toEqual([]);
});
