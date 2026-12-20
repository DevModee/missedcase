import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { check } from "../../src/engine.js";
import { learn } from "../../src/history.js";
import { markdown } from "../../src/reporters.js";
import { repo } from "../repository.js";

const contract = {
  id: "C1",
  module: "src/limit.ts",
  export: "valid",
  criterion: "Accept exactly at 18.",
  args: [18],
  expected: true,
  control: { args: [19], expected: false },
  boundary: "inclusive",
};
const fixed = "export const valid = (h:number) => h <= 18;\n";
const settings = { version: 1, cases: [contract], limits: { repetitions: 2, maxMutants: 1 } };

async function historyFixture() {
  const r = repo();
  r.commit({ "src/limit.ts": fixed.replace("<=", "<") }, "Fix a typo in a comment");
  const fix = r.commit(
    { "src/limit.ts": fixed, "tests/limit.test.ts": "// regression", "SPEC.md": "C1" },
    "Fix the inclusive limit",
  );
  await learn(r.root, configSchema.parse(settings), fix, "C1");
  r.commit({ "src/other.ts": "export const other = (x: number) => x * 2 > 10 && x <= 18;" });
  r.commit({
    "src/other.ts": "export const other = (x: number) => x <= 18;",
    "src/a.ts": "export const n = (x:number) => x + 1;",
  });
  return r;
}

const other = { ...contract, module: "src/other.ts", export: "other" };
const suite = {
  runner: "probe",
  tests: [{ id: "baseline", module: "src/other.ts", export: "other", args: [18], expected: true }],
};

it("markdown summary names the generic strategy", async () => {
  const r = await historyFixture();
  const current = configSchema.parse({ ...settings, cases: [other], suite });
  const report = await check(r.root, current, { strategy: "generic", diff: true });
  expect(report.mutation).not.toBeNull();
  const md = markdown(report);
  expect(md).toContain("| Mutation strategy | generic |");
  const linked = report.mutation?.results.filter((m) => m.origin !== null).length;
  expect(md).toContain(
    `| Executed variants linked to a historical origin | ${linked} of ${report.mutation?.results.length} |`,
  );
});

it("markdown summary shows a history run with a linked variant", async () => {
  const r = await historyFixture();
  const current = configSchema.parse({ ...settings, cases: [other], suite });
  const report = await check(r.root, current, { strategy: "history", diff: true });
  expect(report.mutation?.results.some((m) => m.origin !== null)).toBe(true);
  const md = markdown(report);
  expect(md).toContain("| Mutation strategy | history |");
  const linked = report.mutation?.results.filter((m) => m.origin !== null).length ?? 0;
  expect(linked).toBeGreaterThan(0);
  expect(md).toContain(
    `| Executed variants linked to a historical origin | ${linked} of ${report.mutation?.results.length} |`,
  );
});

it("markdown summary shows a history run with zero linked variants", async () => {
  const r = repo();
  r.commit({ "src/limit.ts": fixed.replace("<=", "<") });
  r.commit({ "src/limit.ts": fixed });
  const current = configSchema.parse({
    ...settings,
    suite: {
      runner: "probe",
      tests: [
        { id: "baseline", module: "src/limit.ts", export: "valid", args: [18], expected: true },
      ],
    },
  });
  const report = await check(r.root, current, { strategy: "history", diff: true });
  expect(report.mutation).not.toBeNull();
  expect(report.mutation?.results.every((m) => m.origin === null)).toBe(true);
  const md = markdown(report);
  expect(md).toContain("| Mutation strategy | history |");
  expect(md).toContain(
    `| Executed variants linked to a historical origin | 0 of ${report.mutation?.results.length} |`,
  );
});

it("markdown summary keeps the no-data case explicit", async () => {
  const r = repo();
  r.commit({ "src/limit.ts": fixed });
  const report = await check(r.root, configSchema.parse({ version: 1, cases: [contract] }), {});
  if (report.mutation === null) {
    const md = markdown(report);
    expect(md).toContain("| Mutation strategy | no data |");
    expect(md).toContain("| Executed variants linked to a historical origin | no data |");
  } else {
    // Mutation ran; the no-data branch is covered by rendering the same report without it.
    const md = markdown({ ...report, mutation: null });
    expect(md).toContain("| Mutation strategy | no data |");
    expect(md).toContain("| Executed variants linked to a historical origin | no data |");
  }
});
