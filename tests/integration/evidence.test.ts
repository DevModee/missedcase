import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { Budget, limitsFor } from "../../src/budget.js";
import { configSchema } from "../../src/config.js";
import { caseSchema } from "../../src/contracts.js";
import { snapshots } from "../../src/git.js";
import { Session } from "../../src/session.js";
import { verifyCase } from "../../src/verify.js";
import { repo } from "../repository.js";

const expiry = caseSchema.parse({
  id: "C1",
  module: "coupon.ts",
  export: "valid",
  args: [18],
  expected: true,
  control: { args: [19], expected: false },
  criterion: "The exact expiry hour is valid.",
});
function session(root: string, opts = {}) {
  return new Session(
    snapshots(root, { worktree: false }),
    configSchema.parse({ version: 1, ...opts }),
    new Budget(limitsFor("quick", { repetitions: 2 })),
  );
}

it("verifies the same export assertion twice on each side and leaves the original tree clean", async () => {
  const r = repo();
  const base = r.commit({ "coupon.ts": "export const valid = (h: number) => h < 18" });
  const head = r.commit({ "coupon.ts": "export const valid = (h: number) => h <= 18" });
  r.put("coupon.ts", "local edit");
  const s = session(r.root);
  const result = await verifyCase(s, expiry);
  expect(result.verdict).toBe("verified-fix");
  expect(result.before.map((o) => o.actual)).toEqual([false, false]);
  expect(result.after.map((o) => o.actual)).toEqual([true, true]);
  expect(s.attempts.map((a) => a.revision)).toEqual([
    base,
    base,
    head,
    head,
    base,
    base,
    head,
    head,
  ]);
  expect(r.git("status", "--porcelain")).toBe("M coupon.ts");
  expect(JSON.stringify(s.attempts)).not.toContain(r.root);
});

it("keeps an import failure, wrong lockfile and failing control out of verified fixes", async () => {
  const r = repo();
  r.commit({ "coupon.ts": "import './missing.mjs'; export const valid = () => false" });
  r.commit({ "coupon.ts": "export const valid = (h:number) => h<=18" });
  const out = await verifyCase(session(r.root), expiry);
  expect(out.verdict).toBe("inconclusive");
  expect(out.controls.before[0]?.status).toBe("error");
  r.commit({ "coupon.ts": "export const valid = () => true", "package-lock.json": "{}" });
  expect((await verifyCase(session(r.root), expiry)).reason).toContain("Lockfiles differ");
  expect((await verifyCase(session(r.root, { dependencies: "none" }), expiry)).reason).toContain(
    "control",
  );
});

it.each(["control", "assertion"])("keeps a mixed %s timeout inconclusive", async (phase) => {
  const r = repo();
  r.commit({ "coupon.ts": "export const valid = (h:number) => h<=18" });
  const s = session(r.root);
  const observe = s.observe.bind(s);
  let count = 0;
  s.observe = (...args) => {
    if (args[2].endsWith(phase) && ++count === 2)
      return Promise.resolve({ kind: "timeout", reason: "Worker timed out." });
    return observe(...args);
  };
  const result = await verifyCase(s, expiry);
  expect(result.verdict).toBe("inconclusive");
  expect(result.reason).toContain("timed out");
  expect(phase === "control" ? result.controls.after : result.after).toMatchObject([
    { status: "passed" },
    { status: "timeout" },
  ]);
});

it("detects same-input instability in new processes", async () => {
  const r = repo();
  r.commit({ "coupon.ts": "export const valid = (h: number) => h < 18" });
  r.commit({ "coupon.ts": "export const valid = (h: number) => h===18 ? process.pid : false" });
  const out = await verifyCase(session(r.root), expiry);
  expect(out.verdict).toBe("flaky");
});

it("compares two implementations with the same input and no automatic reference oracle", async () => {
  const r = repo();
  r.commit({
    "coupon.ts":
      "export const valid = (h: number) => h <= 18; export const old = (h:number) => h<18",
  });
  const c = caseSchema.parse({
    ...expiry,
    expected: undefined,
    intent: "compare",
    reference: { module: "coupon.ts", export: "old" },
  });
  const result = await verifyCase(session(r.root), c);
  expect(result.mode).toBe("implementations");
  expect(result.verdict).toBe("difference");
  expect(result.before[0]?.actual).toBe(false);
  expect(result.after[0]?.actual).toBe(true);
});

it("applies a fixed UTC clock only to direct probes", async () => {
  const r = repo();
  r.commit({
    "coupon.ts":
      "export const valid = (h: number) => h <= new Date().getUTCHours() && Date.now() === new Date().valueOf()",
  });
  const out = await verifyCase(session(r.root, { clock: "2025-01-10T18:00:00.000Z" }), expiry);
  expect(out.verdict).toBe("candidate-only");
  expect(out.after[0]?.actual).toBe(true);
});

it.each(["node", "vitest"] as const)(
  "copies identical %s tests to both commits and checks exact failures",
  async (runner) => {
    const r = repo();
    const imports =
      runner === "node" ? 'import {test} from "node:test";' : 'import {test} from "vitest";';
    const spec = (id: string, n: number, expected: boolean) => `${imports}
import assert from 'node:assert/strict';
import { valid } from './coupon.ts';
test('${id}',()=>assert.equal(valid(${n}),${expected}));`;
    r.commit({ "coupon.ts": "export const valid = (h: number) => h < 18" });
    r.commit({
      "coupon.ts": "export const valid = (h: number) => h <= 18",
      "coupon.test.ts": spec("C1", 18, true),
      "control.test.ts": spec("basic", 19, false),
    });
    const s = session(r.root);
    // The temporary fixture points to the installed runner. Snapshots use only that dependency directory.
    if (runner === "vitest") s.pair.root = process.cwd();
    const c = caseSchema.parse({
      id: "C1",
      module: "coupon.ts",
      test: "coupon.test.ts",
      assertion: "C1",
      criterion: "The exact expiry hour is valid.",
      runner,
      control: { test: "control.test.ts", assertion: "basic" },
    });
    const out = await verifyCase(s, c);
    expect(out.verdict, JSON.stringify(out)).toBe("verified-fix");
    expect(
      new Set(s.attempts.filter((a) => a.phase.endsWith("/assertion")).map((a) => a.overlaySha256))
        .size,
    ).toBe(1);
  },
);
it("prevents pure export probes from overwriting a file outside their copy", async () => {
  const r = repo();
  const marker = join(r.root, "marker");
  r.put("marker", "original");
  r.commit({
    "coupon.ts": `import { writeFileSync } from "node:fs";
 export const valid=()=>{ writeFileSync(${JSON.stringify(marker)},"bad"); return true; };`,
  });
  const out = await verifyCase(session(r.root), expiry);
  expect(out.verdict).toBe("inconclusive");
  expect(readFileSync(marker, "utf8")).toBe("original");
});
