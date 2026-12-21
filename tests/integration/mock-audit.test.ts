import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { mockAudit } from "../../src/mock-audit.js";
import { repo } from "../repository.js";

const config = configSchema.parse({ version: 1 });
const direct = `import { vi as v, expect as check, test } from "vitest";
import { fee as cost, total } from "./shipping";
v.mock(import("./shipping"), async original => ({
  ...await original(),
  fee: v.fn().mockReturnValue(5),
}));
test("shipping", () => {
  check(cost(20)).toBe(5);
  check(total(20)).toBe(25);
  check(cost).toHaveBeenCalledWith(20);
});`;

it("ties a direct assertion to the mocked export, preserving aliases and partial mocks", async () => {
  const r = repo();
  const head = r.commit({ "tests/cart.test.ts": direct, "src/changing.ts": direct });
  const report = await mockAudit(r.root, config);
  expect(report).toMatchObject({ head, scanned: 1, skipped: [], exitCode: 0, worktree: false });
  expect(report.findings).toEqual([
    expect.objectContaining({
      file: "tests/cart.test.ts",
      line: 8,
      column: 3,
      mockLine: 3,
      module: "./shipping",
      export: "fee",
      framework: "vitest",
    }),
  ]);
});

it("follows the actual import through await, a const and a namespace without executing code", async () => {
  const r = repo();
  r.commit({
    "order.spec.js": `import { jest, expect } from "@jest/globals";
import * as shipping from "./shipping.js";
import price from "./price.js";
import { writeFileSync } from "node:fs";
writeFileSync("unexpected.txt", "not static");
jest.mock("./shipping.js", function () { return { fee: jest.fn().mockResolvedValue(5) }; });
jest.mock("./price.js");
test("order", async () => {
  const result = await shipping.fee("secret input");
  expect(result).toEqual(5);
  await expect(price(5)).resolves.not.toBeNull();
});`,
  });
  const report = await mockAudit(r.root, config);
  expect(report.findings).toMatchObject([
    { framework: "jest", export: "fee", line: 10, mockLine: 6 },
    { framework: "jest", export: "default", line: 11, mockLine: 7 },
  ]);
  expect(JSON.stringify(report)).not.toContain("secret input");
  expect(existsSync(join(r.root, "unexpected.txt"))).toBe(false);
});

it("ignores shadowed subjects and framework names, dependency calls, and non-assertions", async () => {
  const r = repo();
  r.commit({
    "billing.test.ts": `import { fee } from "./service";
import { total } from "./pricing";
vi.mock("./service", () => ({fee: vi.fn()}));
test("total", () => {
  expect(total(fee())).toBe(50);
  expect(fee).toHaveBeenCalled();
  expect(fee());
  let value = fee();
  value = total();
  expect(value).toBe(50);
});
function check(fee: Function) { expect(fee()).toBe(5); }
function local(expect: Function) { expect(fee()).toBe(5); }`,
    "api.test.ts": `import { vi, expect } from "./helpers";
import { fee } from "./service";
vi.mock("./service");
expect(fee()).toBe(5);`,
  });
  expect(await mockAudit(r.root, config)).toMatchObject({ scanned: 2, findings: [], skipped: [] });
});

it("suppresses ambiguous mocks, later spreads and type-only imports", async () => {
  const r = repo();
  r.commit({
    "cart.test.ts": `import { fee } from "./service";
import { calc } from "./cart";
import type { rule } from "./rule";
import { load } from "./request";
import { maybe } from "./conditional";
vi.mock("./service", () => ({fee: vi.fn(), ...original}));
vi.mock("./cart");
vi.unmock("./cart");
vi.mock("./rule");
vi.mock("./request", {spy:true});
vi.mock("./conditional", () => { if (enabled) return original; return {maybe: vi.fn()}; });
expect(maybe()).toBe(5);
expect(fee()).toBe(5);
expect(calc()).toBe(5);
expect(rule()).toBe(5);
expect(load()).toBe(5);`,
  });
  expect(await mockAudit(r.root, config)).toMatchObject({ scanned: 1, findings: [] });
});

it("uses suite globs and compares complete changed files against the selected snapshot", async () => {
  const r = repo();
  const settings = configSchema.parse({
    version: 1,
    suite: { runner: "vitest", files: ["cases/*.ts"] },
  });
  const base = r.commit({ "cases/old.ts": direct, "ignored.test.ts": direct });
  const head = r.commit({ "cases/added.ts": direct });
  r.put("cases/local.ts", direct);
  const diff = await mockAudit(r.root, settings, { base, head });
  expect(diff).toMatchObject({ base, head, scanned: 1, findings: [{ file: "cases/added.ts" }] });
  const local = await mockAudit(r.root, settings, { worktree: true, diff: true });
  expect(local).toMatchObject({
    base: head,
    worktree: true,
    scanned: 1,
    findings: [{ file: "cases/local.ts" }],
  });
  expect(local.tree).not.toBe(diff.tree);
});

it("reports parser and size skips alongside usable global-framework findings", async () => {
  const r = repo();
  r.commit({
    "a.test.js": "import { check } from './api'; jest.mock('./api'); expect(check()).toBe(true);",
    "b.test.js": "expect(;",
    "c.test.js": " ".repeat(1024 * 1024 + 1),
  });
  expect(await mockAudit(r.root, config)).toMatchObject({
    scanned: 1,
    skipped: ["b.test.js", "c.test.js"],
    findings: [{ framework: "jest", export: "check" }],
    exitCode: 2,
  });
});

it("audits CommonJS namespace and destructured imports without assuming real wrappers are fakes", async () => {
  const r = repo();
  r.commit({
    "freight.test.cjs": `const {jest, expect} = require("@jest/globals");
const { fee: price, wrap } = require("./cost");
const cart = require("./cart");
jest.mock("./cost",()=>({fee: jest.fn(() => 5), wrap: jest.fn(actual.wrap)}));
jest.mock("./cart");
expect(price()).toBe(5);
expect(wrap()).toBe(5);
expect(cart.total()).toBe(7);`,
    "local.test.js": `function require(name) {return local[name]}
const {fee} = require("./cost");
jest.mock("./cost");
expect(fee()).toBe(5);`,
  });
  expect(await mockAudit(r.root, config)).toMatchObject({
    scanned: 2,
    findings: [
      { file: "freight.test.cjs", module: "./cost", export: "fee" },
      { file: "freight.test.cjs", module: "./cart", export: "total" },
    ],
  });
});
