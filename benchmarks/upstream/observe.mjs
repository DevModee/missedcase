import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { environment, inside, run, sha, writeTree } from "../comparators/fixture.mjs";

const timeoutMs = 30_000;
const preload = `
const { isMainThread } = require("node:worker_threads");
if (!process.permission || process.permission.has("net") || process.permission.has("child")) {
  throw new Error("The benchmark requires network and child-process restrictions.");
}
if (isMainThread) process.on("exit", () => {
  process.stderr.write("DRIVER_RSS " + process.resourceUsage().maxRSS + "\\n");
});
`;

export const policy = {
  repeats: 3,
  timeoutMs,
  seed: 42,
  timezone: "UTC",
  modelCalls: 0,
  scope: "Upstream functional JavaScript tests only",
  network: "Node --permission without network access",
  options: {
    mocha: ["--reporter", "json", "--no-package", "--no-config"],
    ava: ["--serial", "--tap"],
    vitest: [
      "run",
      "--reporter=json",
      "--maxWorkers=1",
      "--pool=threads",
      "--no-file-parallelism",
      "--no-cache",
      "--no-fs-module-cache",
      "--configLoader=native",
      "--no-coverage",
      "--no-watch",
      "--update=none",
      "--no-isolate",
    ],
    "node:test": ["--test", "--test-isolation=none", "--test-reporter=tap"],
  },
};

function failedTest(files, name, text, type) {
  const normalized = text.replaceAll("\\\\", "/").replaceAll("\\", "/");
  const hits = files
    .map((file) => {
      const pos = normalized.indexOf(`/${file}:`);
      if (pos < 0) return null;
      const line = Number(normalized.slice(pos + file.length + 2).match(/^\d+/)?.[0]);
      return line > 0 ? { file, line, pos } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.pos - b.pos);
  const hit = hits[0];
  return { file: hit?.file ?? null, line: hit?.line ?? null, titleSha256: sha(name.trim()), type };
}

function tap(text, runner, files) {
  const clean = text.replaceAll("\r", "");
  const records = [...clean.matchAll(/^(not ok|ok) (\d+) - (.*)$/gm)];
  const plan = Number(/^1\.\.(\d+)$/m.exec(clean)?.[1]);
  assert(
    plan > 0 && plan === records.length && plan === Number(/^# tests (\d+)$/m.exec(clean)?.[1]),
  );
  const failures = [];
  for (const [i, record] of records.entries()) {
    assert.equal(Number(record[2]), i + 1);
    if (record[1] === "ok") continue;
    const row = clean.slice(record.index, records[i + 1]?.index);
    // AVA can wrap an uncaught error as AssertionError. Require a reported assertion method.
    const asserted =
      runner === "ava"
        ? /^\s+assertion:\s+t\.[a-zA-Z]+\(/m.test(row)
        : /^\s+code:\s+'ERR_ASSERTION'$/m.test(row);
    const stack = runner === "ava" ? row : row.split("  stack:").at(-1);
    failures.push(
      failedTest(
        files,
        record[3],
        stack,
        asserted ? "assertion" : /\bRangeError\b/.test(row) ? "RangeError" : "error",
      ),
    );
  }
  const passed = Number(/^# pass (\d+)$/m.exec(clean)?.[1]);
  assert.equal(Number(/^# fail (\d+)$/m.exec(clean)?.[1]), failures.length);
  assert.equal(passed + failures.length, plan);
  return { tests: plan, passed, failures };
}

function decode(runner, files, stdout, json) {
  const skips = files.includes("test/bisector-test.js")
    ? ["bisector(comparator).left(array, value) keeps non-comparable values to the right"]
    : [];
  if (runner === "node:test" || runner === "ava") return tap(stdout, runner, files);
  if (runner === "mocha") {
    const data = JSON.parse(stdout);
    const failures = data.failures.map((f) =>
      failedTest(
        files,
        f.title,
        f.err.stack,
        f.err.code === "ERR_ASSERTION"
          ? "assertion"
          : f.err.name === "RangeError" || /^RangeError\b/.test(f.err.stack)
            ? "RangeError"
            : "error",
      ),
    );
    assert.equal(data.stats.failures, failures.length);
    assert.equal(data.stats.tests, data.stats.passes + failures.length + skips.length);
    assert.equal(data.stats.pending, skips.length);
    assert.deepEqual(
      data.pending.map((test) => test.title),
      skips,
    );
    return { tests: data.stats.tests, passed: data.stats.passes, skipped: skips.length, failures };
  }
  const data = JSON.parse(readFileSync(json, "utf8"));
  assert.equal(data.testResults.length, files.length);
  const failures = [],
    pending = [];
  for (const suite of data.testResults) {
    assert(suite.assertionResults.length > 0);
    for (const t of suite.assertionResults) {
      if (t.status === "pending" || t.status === "skipped") {
        pending.push(t.title);
        continue;
      }
      assert(["failed", "passed"].includes(t.status));
      if (t.status !== "failed") continue;
      const detail = t.failureMessages.join("\n");
      failures.push(
        failedTest(
          files,
          t.title,
          detail,
          /AssertionError \[ERR_ASSERTION\]/.test(detail)
            ? "assertion"
            : /\bRangeError\b/.test(detail)
              ? "RangeError"
              : "error",
        ),
      );
    }
  }
  assert.equal(data.numFailedTests, failures.length);
  assert.deepEqual(pending, skips);
  assert.equal(data.numTotalTests, data.numPassedTests + failures.length + skips.length);
  return {
    tests: data.numTotalTests,
    passed: data.numPassedTests,
    skipped: skips.length,
    failures,
  };
}

const cli = {
  ava: "ava/entrypoints/cli.js",
  mocha: "mocha/bin/mocha.js",
  vitest: "vitest/vitest.mjs",
};
export async function observe(batch, tools, runner, source, tests, row) {
  const dir = mkdtempSync(join(batch, "suite-"));
  const cwd = join(dir, "project");
  const home = join(dir, "home");
  const env = environment(home);
  const json = join(home, "result.json");
  const loader = join(dir, "policy.cjs");
  try {
    writeFileSync(loader, preload, { flag: "wx" });
    writeTree(cwd, source, Object.fromEntries(tests));
    const modules = inside(cwd, "node_modules");
    mkdirSync(modules);
    const deps = [];
    if (runner === "ava" || runner === "vitest") deps.push(runner);
    if (row.repo === "d3/d3-array") deps.push("internmap", "d3-dsv", "d3-random");
    for (const name of deps) {
      const installed = name === "d3-random" && runner === "mocha" ? "d3-random-old" : name;
      symlinkSync(inside(tools, installed), inside(modules, name), "junction");
    }
    if (runner === "ava") {
      env.AVA_FAKE_SCM_ROOT = "package.json";
      writeFileSync(
        join(cwd, "ava.config.mjs"),
        "export default {cache:false, explicitlyForwardNodeArguments:false};\n",
        { flag: "wx" },
      );
    }
    if (runner === "vitest") {
      // Bound workspace discovery at this fixture without editing the upstream config.
      writeFileSync(join(cwd, "pnpm-workspace.yaml"), "packages: []\n", { flag: "wx" });
    }

    // Repeat the permission policy in NODE_OPTIONS for AVA and Vitest threads.
    const restrictions = [
      "--permission",
      `--allow-fs-read=${dir}`,
      `--allow-fs-read=${tools}`,
      `--allow-fs-write=${home}`,
      `--require=${loader}`,
    ];
    if (["ava", "vitest"].includes(runner)) restrictions.push("--allow-worker");
    if (runner === "vitest") restrictions.push("--allow-addons");
    env.NODE_OPTIONS = restrictions.map((s) => JSON.stringify(s)).join(" ");
    const files = [...tests.keys()].filter(
      (f) => f === "test.js" || f.endsWith(".mjs") || f.endsWith("-test.js"),
    );
    assert(files.length > 0);
    const args = [`--random-seed=${policy.seed}`];
    if (runner !== "node:test") args.push(inside(tools, cli[runner]));
    args.push(...policy.options[runner]);
    if (runner === "vitest") args.push(`--outputFile=${json}`);
    else args.push(...files);
    const { code, durationMs, timedOut, stdout, driverPeakKiB } = await run(
      cwd,
      env,
      args,
      timeoutMs,
    );
    const cost = { code, durationMs, peakKiB: driverPeakKiB };
    try {
      if (timedOut) return { ...cost, status: "timeout" };
      const result = decode(runner, files, stdout, json);
      const count = result.failures.length;
      assert.equal(code, runner === "mocha" ? Math.min(count, 255) : Number(count > 0));
      assert(result.tests > 0);
      assert(result.failures.every((f) => f.file && f.line));
      return { ...cost, status: count ? "failed" : "passed", ...result };
    } catch {
      return {
        ...cost,
        status: "inconclusive",
        report: runner === "vitest" ? existsSync(json) : !!stdout,
      };
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}

export function summary(attempts) {
  const normalized = attempts.map(({ status, tests, passed, failures = [] }) =>
    JSON.stringify({
      status,
      tests,
      passed,
      failures: [...failures].sort((a, b) => a.titleSha256.localeCompare(b.titleSha256)),
    }),
  );
  const stable = new Set(normalized).size === 1;
  return { status: stable ? attempts[0].status : "unstable", attempts };
}
