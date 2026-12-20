import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { type Run, runSuite, suiteOutcomeSchema } from "../../src/adapters/suite.js";

let cwd: string;
const file = "coupon cases.test.ts";

beforeEach(() => {
  // This fixture starts the runner directly, bypassing withCopy's canonical cwd.
  cwd = mkdtempSync(join(realpathSync.native(tmpdir()), "missedcase suite "));
  writeFileSync(join(cwd, "package.json"), '{"type":"module"}');
  mkdirSync(join(cwd, "node_modules"));
});

afterEach(() => {
  const dependency = join(cwd, "node_modules", "vitest");
  if (existsSync(dependency)) unlinkSync(dependency);
  rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
});

const run: Run = async (args, env) => {
  const child = spawnSync(process.execPath, args, {
    cwd,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: cwd,
      TEMP: cwd,
      TMP: cwd,
      ...env,
    },
    encoding: "utf8",
    timeout: 15_000,
    windowsHide: true,
  });
  if (child.error) throw child.error;
  return { code: child.status, timedOut: false, stdout: child.stdout, stderr: child.stderr };
};

describe.each(["node", "vitest"] as const)("%s adapter", (runner) => {
  const prelude = `import { test, describe, beforeEach } from "${runner === "node" ? "node:test" : "vitest"}";
    import assert from "node:assert/strict";`;
  beforeEach(() => {
    if (runner === "vitest") {
      symlinkSync(
        resolve("node_modules/vitest"),
        join(cwd, "node_modules/vitest"),
        process.platform === "win32" ? "junction" : "dir",
      );
    }
  });
  function suite(source: string, assertion?: string) {
    writeFileSync(join(cwd, file), prelude + source);
    return runSuite(cwd, runner, [file], run, assertion);
  }

  it("accepts suites with skipped siblings and preserves the original files", async () => {
    const result = await suite(
      `
      describe("suite", () => {
        beforeEach(() => assert.ok(true));
        test("C1", () => { const n: number = 18; assert.equal(n,18) });
        test.skip("later", () => {});
      });
    `,
      "C1",
    );
    expect(result).toMatchObject({ status: "passed", total: 2, passed: 1, skipped: 1, failed: 0 });
    expect(readdirSync(join(cwd, "node_modules"))).toEqual(runner === "node" ? [] : ["vitest"]);
    expect(suiteOutcomeSchema.parse(result)).toEqual(result);
    expect(z.toJSONSchema(suiteOutcomeSchema).additionalProperties).toBe(false);
  });

  it("identifies the same failing assertion without leaking logs, paths or names", async () => {
    const statement = runner === "node" ? "assert.equal(1, 2)" : "expect(1).toBe(2)";
    const source = `${runner === "vitest" ? 'import { expect } from "vitest";' : ""}
      console.log("private output");
      describe("group",()=> test("private criterion", () => ${statement}));`;
    const result = await suite(source, "private criterion");
    expect(result).toMatchObject({ status: "failed", failed: 1, passed: 0 });
    expect(result.failedTests).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("private");
    expect(JSON.stringify(result)).not.toContain(cwd);
    expect(await suite(source, "private criterion")).toEqual(result);
  });

  it("tracks every selected file and counts only test leaves", async () => {
    const second = "extra.test.ts";
    writeFileSync(join(cwd, file), `${prelude}test("left",()=>{});`);
    writeFileSync(
      join(cwd, second),
      `${prelude}describe("checks",()=>{test("right",()=>assert.equal(2,1))})`,
    );
    const result = await runSuite(cwd, runner, [file, second], run);
    expect(result).toMatchObject({ status: "failed", total: 2, passed: 1, failed: 1 });
  });

  it.each([
    ["missing import", 'import "./missing.js"; test("C1",()=>{})'],
    ["unrelated exception", 'test("C1",()=>{ throw new Error("assertion failed") })'],
    ["broken hook", 'beforeEach(()=>assert.fail("setup")); test("C1",()=>{})'],
    ["skipped", 'test.skip("C1",()=>{});test("other",()=>{})'],
    ["missing match", 'test("C10",()=>{})'],
    ["duplicate", 'test("C1",()=>{});test("C1",()=>{})'],
    ["wrong failure", 'test("C1",()=>{});test("C2",()=>assert.fail("wrong"))'],
    ["production assertion", 'import { bad } from "./subject.mjs"; test("C1",bad)'],
  ])("does not certify a %s", async (_label, source) => {
    writeFileSync(
      join(cwd, "subject.mjs"),
      'import assert from "node:assert/strict";export function bad(){assert.equal(1,2)}',
    );
    expect(await suite(source, "C1")).toMatchObject({
      status: "error",
      failed: 0,
      failedTests: [],
    });
  });

  it("rejects an empty test file even without a named assertion", async () => {
    expect((await suite("")).status).toBe("error");
  });
});

it("rejects missing, unsafe and duplicate paths before spawning", async () => {
  const never: Run = async () => {
    throw new Error("unexpected spawn");
  };
  writeFileSync(join(cwd, file), "");
  for (const files of [[], ["../escape.ts"], ["--test.mjs"], ["missing.test.ts"], [file, file]]) {
    expect((await runSuite(cwd, "node", files, never)).status).toBe("error");
  }
  expect((await runSuite(cwd, "vitest", [file], never)).reason).toContain("Install Vitest 5");
});

it("rejects unstructured output and treats timeout as incomplete", async () => {
  writeFileSync(join(cwd, file), "");
  const unstructured = {
    code: 0,
    stdout: "PASSED\nMISSEDCASE_SUITE {}",
    stderr: "",
    timedOut: false,
  };
  expect((await runSuite(cwd, "node", [file], async () => unstructured)).status).toBe("error");
  expect(
    (await runSuite(cwd, "node", [file], async () => ({ ...unstructured, timedOut: true }))).status,
  ).toBe("timeout");
});
