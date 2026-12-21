import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { stateful } from "../../src/stateful.js";

const status = { from: "open", export: "count", expected: 0, to: "open" };
const submit = { from: "open", export: "submit", args: ["A"], expected: 1, to: "sent" };
const retry = { ...submit, from: "sent" };
const plan = {
  version: 1,
  module: "queue.mjs",
  criterion: "Retrying the same request must leave one queued item.",
  initial: "open",
  depth: 3,
  transitions: [status, submit, retry],
};
const broken = `
  const queue = [];
  export const count = () => queue.length;
  export async function submit(id) { return queue.push(id); }
`;
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "stateful-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return (body: string, input: unknown = plan) => {
    writeFileSync(join(root, "queue.mjs"), body);
    writeFileSync(join(root, "state.json"), JSON.stringify(input));
    return stateful(root, "state.json");
  };
}

it("preserves state within a path, shrinks a retry failure and resets between paths", async () => {
  const run = fixture();
  const first = await run(broken);
  expect(first).toMatchObject({
    exitCode: 1,
    total: 4,
    checked: 3,
    finding: { sequence: [submit, retry], originalLength: 3, actual: 2, shrinkError: null },
  });
  const again = await run(broken);
  expect(again.finding).toEqual(first.finding);
  expect(again.moduleSha256).toEqual(first.moduleSha256);
  const repaired = await run(
    broken.replace("return queue.push(id)", "return queue.includes(id) ? count() : queue.push(id)"),
  );
  expect(repaired).toMatchObject({
    exitCode: 0,
    total: 4,
    checked: 4,
    finding: null,
    planSha256: first.planSha256,
  });
  expect(repaired.moduleSha256).not.toEqual(first.moduleSha256);
}, 60000);

it("keeps a loop when earlier calls cause the failure", async () => {
  const result = await fixture()("let n=0; export const count=()=>++n===3?1:0", {
    ...plan,
    transitions: [status],
  });
  expect(result.finding).toMatchObject({ sequence: [status, status, status], actual: 1 });
}, 30000);

it("rejects ambiguous, unreachable, unsafe or excessive plans before loading code", async () => {
  const run = fixture();
  await expect(
    run("", { ...plan, transitions: [submit, { ...submit, expected: 2 }] }),
  ).rejects.toThrow("Ambiguous");
  await expect(run("", { ...plan, depth: 1 })).rejects.toThrow("Unreachable");
  await expect(run("", { ...plan, module: "../queue.mjs" })).rejects.toThrow("Invalid state model");
  await expect(
    run("", { ...plan, transitions: [{ ...submit, args: [{ password: "example" }] }] }),
  ).rejects.toThrow("private data");
  await expect(
    run("", { ...plan, depth: 7, transitions: [status, { ...status, export: "other" }] }),
  ).rejects.toThrow("64 sequences");
});

it("treats throws, unstable results and timeouts as inconclusive", async () => {
  const run = fixture();
  for (const body of [
    "throw new Error()",
    "return process.hrtime.bigint().toString()",
    "while(true){}",
  ]) {
    const result = await run(`export function count(){${body}}`, {
      ...plan,
      transitions: [status],
      timeoutMs: body.startsWith("while") ? 200 : 10000,
    });
    expect(result).toMatchObject({
      exitCode: 2,
      checked: 0,
      finding: null,
      pending: [status, status, status],
    });
    if (body.includes("hrtime")) expect(result.incomplete).toMatch(/disagreed/);
  }
}, 30000);

it("keeps the confirmed witness if a shorter candidate throws", async () => {
  const result = await fixture()(`
    let observed = false;
    let size = 0;
    export function count() { observed = true; return size; }
    export function submit() { if (!observed) throw new Error(); return ++size; }
  `);
  expect(result).toMatchObject({
    exitCode: 1,
    finding: { sequence: [status, submit, retry], actual: 2, shrinkError: expect.any(String) },
  });
}, 30000);
