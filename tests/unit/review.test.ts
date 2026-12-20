import { expect, it } from "vitest";
import { configSchema, init, loadConfig } from "../../src/config.js";
import { snapshots } from "../../src/git.js";
import { brief, reviewPlan } from "../../src/review.js";
import { repo } from "../repository.js";

const contract = {
  id: "C1",
  module: "src/a.js",
  export: "valid",
  args: [18],
  expected: true,
  control: { args: [19], expected: false },
  criterion: "Accept 18.",
};
const config = configSchema.parse({
  version: 1,
  review: {
    source: "SPEC.md",
    interface: "valid(hour)",
    isolation: "contract-only",
    seen: ["spec", "interface"],
  },
  cases: [contract],
});
it("reveals only criteria and interface, then rejects a changed plan", () => {
  const r = repo();
  r.put("SPEC.md", "## Deadline\nC1: Accept 18.\n");
  const packet = brief(r.root, config);
  expect(Object.keys(packet)).toEqual(["source", "sourceSha256", "criteria", "interface"]);
  expect(() => reviewPlan(r.root, config)).toThrow(/freeze/);
  const receipt = reviewPlan(r.root, config, true);
  expect(receipt).toEqual(reviewPlan(r.root, config));
  expect(() =>
    reviewPlan(r.root, configSchema.parse({ ...config, cases: [{ ...contract, args: [17] }] })),
  ).toThrow(/freeze/);
  r.put("SPEC.md", "C1: Accept 18.\nC1: Reject 18.");
  expect(() => brief(r.root, config)).toThrow(/Conflicting/);
});
it("will not certify a shared review or conflicting expectations", () => {
  expect(() =>
    configSchema.parse({ ...config, review: { ...config.review, seen: ["patch"] } }),
  ).toThrow(/shared/);
  expect(() =>
    reviewPlan(
      repo().root,
      configSchema.parse({
        version: 1,
        cases: [contract, { ...contract, id: "C2", expected: false }],
      }),
    ),
  ).toThrow(/Conflicting/);
});
it("initializes only a new project file and rejects commands and path escapes", () => {
  const r = repo();
  r.put("package.json", JSON.stringify({ devDependencies: { vitest: "5" } }));
  expect(init(r.root).suite.runner).toBe("vitest");
  expect(loadConfig(r.root).cases).toEqual([]);
  expect(() => init(r.root)).toThrow(/exists/);
  expect(() => configSchema.parse({ version: 1, command: "echo something" })).toThrow();
  expect(() =>
    configSchema.parse({ version: 1, cases: [{ ...contract, module: "../a.js" }] }),
  ).toThrow();
});

it("pins the named assertion and control bytes to the actual candidate, independently of the working tree", () => {
  const r = repo();
  const configNamed = configSchema.parse({
    ...config,
    cases: [
      {
        id: "C1",
        criterion: "Accept 18.",
        module: "index.ts",
        test: "exact.test.ts",
        assertion: "C1",
        runner: "node",
        control: { test: "control.test.ts", assertion: "control" },
      },
    ],
  });
  r.put("SPEC.md", "C1: Accept 18.");
  const original = r.commit({
    "exact.test.ts": "assert.equal(accept(18), true)",
    "control.test.ts": "assert.equal(accept(19), false)",
  });
  const receipt = reviewPlan(r.root, configNamed, true);
  r.commit({ "exact.test.ts": "assert.equal(accept(17), true)" });
  expect(() =>
    reviewPlan(r.root, configNamed, false, snapshots(r.root, { worktree: false }).head),
  ).toThrow(/freeze/);
  r.put("exact.test.ts", "assert.equal(accept(18), true)");
  r.put("control.test.ts", "assert.equal(accept(20), false)");
  expect(() =>
    reviewPlan(r.root, configNamed, false, snapshots(r.root, { worktree: true }).head),
  ).toThrow(/freeze/);
  expect(
    reviewPlan(
      r.root,
      configNamed,
      false,
      snapshots(r.root, { worktree: false, head: original }).head,
    ),
  ).toEqual(receipt);
});
