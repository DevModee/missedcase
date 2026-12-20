import { strict as assert } from "node:assert";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inside, run, sha, tools, writeTree } from "./fixture.mjs";

const flags = [
  "--permission",
  "--allow-fs-read=.",
  "--random-seed=42",
  "--test",
  "--test-isolation=none",
  "--test-reporter=./probe-reporter.mjs",
];
const prefix = ["node", ...flags].join(" ");
const baseNames = ["base-1", "base-2", "base-3"];
const targetFile = "regression.test.mjs";
const baselineFile = "baseline.test.mjs";
const controlFile = "control.test.mjs";
const testdelta = inside(tools, "testdelta/dist/src/cli.js");
const stryker = inside(tools, "@stryker-mutator/core/bin/stryker.js");

export const policy = {
  repeats: 3,
  testCommand: prefix,
  timeoutMs: 8000,
  deltaMs: 30000,
  mutationMs: 120000,
  mutantTimeoutMs: 3000,
  concurrency: 1,
};

// Measure the named driver only. Its workers and the probe's own RSS are separate.
async function driver(cwd, env, args, timeoutMs) {
  const sample = `if (process.ppid === ${process.pid}) process.once("exit",()=>process.stderr.write("\\nDRIVER_RSS " + process.resourceUsage().maxRSS + "\\n"));`;
  return run(
    cwd,
    env,
    ["--import", `data:text/javascript,${encodeURIComponent(sample)}`, ...args],
    timeoutMs,
  );
}

export async function deltaVersion(cwd, env) {
  const result = await run(cwd, env, [testdelta, "--version"], policy.timeoutMs);
  assert.equal(result.code, 0);
  assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+$/);
  return result.stdout.trim();
}

function summary(raw, names) {
  const lines = raw.split(/\r?\n/).filter((x) => x.startsWith("MC_RESULT "));
  if (lines.length !== 1) return null;
  try {
    const result = JSON.parse(lines[0].slice(10));
    if (!Number.isSafeInteger(result.peakKiB) || result.peakKiB <= 0) return null;
    assert.deepEqual(result.tests.map((t) => t.name).sort(), [...names].sort());
    for (const item of result.tests) {
      if (!["passed", "assertion", "error", "skipped"].includes(item.status)) return null;
      if (![null, "RangeError", "TypeError", "SyntaxError"].includes(item.exception)) return null;
      if (item.actualSha256 !== null && !/^[0-9a-f]{64}$/.test(item.actualSha256)) return null;
    }
    return {
      peakKiB: result.peakKiB,
      tests: result.tests.map(({ name, status, exception, actualSha256 }) => ({
        name,
        status,
        exception,
        actualSha256,
      })),
    };
  } catch {
    return null;
  }
}

function observation({ stdout, code, exitCode, durationMs, timedOut }, names) {
  const statusCode = exitCode ?? code;
  const data = summary(stdout, names);
  const failed = data?.tests.filter((t) => t.status === "assertion") ?? [];
  const ok =
    data?.tests.every((t) => ["passed", "assertion"].includes(t.status)) &&
    statusCode === (failed.length ? 1 : 0);
  const status = timedOut
    ? "timeout"
    : !ok
      ? "inconclusive"
      : failed.length
        ? "assertion"
        : "passed";
  return {
    status,
    code: statusCode,
    durationMs,
    peakKiB: data?.peakKiB ?? null,
    tests: data?.tests ?? [],
  };
}

function collapse(samples) {
  const shapes = new Set(samples.map(({ status, tests }) => JSON.stringify([status, tests])));
  return shapes.size === 1 ? samples[0].status : "unstable";
}

export async function direct(cwd, env, files, tests) {
  writeTree(cwd, files, tests);
  const control = [],
    baseline = [];
  for (let i = 0; i < policy.repeats; i++) {
    control.push(
      observation(await run(cwd, env, [...flags, controlFile], policy.timeoutMs), ["control"]),
    );
    baseline.push(
      observation(await run(cwd, env, [...flags, baselineFile], policy.timeoutMs), baseNames),
    );
  }
  return {
    control: collapse(control),
    baseline: collapse(baseline),
    controlAttempts: control,
    baselineAttempts: baseline,
  };
}

export async function compareRevisions(cwd, env, projection, probes) {
  const args = [
    testdelta,
    "verify",
    "--base",
    projection.base,
    "--head",
    projection.head,
    "--json",
    "--command",
    `${prefix} {tests}`,
    "--timeout",
    String(policy.timeoutMs),
  ];
  const attempts = [];
  for (let i = 0; i < policy.repeats; i++) {
    const result = await driver(cwd, env, args, policy.deltaMs);
    const cost = {
      durationMs: result.durationMs,
      driverPeakKiB: result.driverPeakKiB,
      code: result.code,
    };
    try {
      const data = JSON.parse(result.stdout);
      assert.equal(data.schemaVersion, 1);
      assert.equal(data.mergeBase, projection.base);
      assert.equal(data.head, projection.head);
      assert.deepEqual(data.testFiles, [targetFile]);
      assert.equal(data.command, `${prefix} ${targetFile}`);
      const exits = { PROVEN: 0, WEAK: 2, BROKEN: 3, REGRESSION: 4 };
      assert(Object.hasOwn(exits, data.verdict));
      assert.equal(exits[data.verdict], result.code);
      const before = observation(data.before, ["regression"]);
      const after = observation(data.after, ["regression"]);
      attempts.push({ ...cost, verdict: data.verdict, before, after });
    } catch {
      attempts.push({
        ...cost,
        verdict: result.timedOut ? "timeout" : "unavailable",
        before: null,
        after: null,
      });
    }
  }
  const statuses = new Set(attempts.map((x) => x.verdict));
  const verdict = statuses.size === 1 ? attempts[0].verdict : "unstable";
  const controls = probes.before.control === "passed" && probes.after.control === "passed";
  let evidence = "inconclusive";
  if (controls && attempts.every((x) => x.before && x.after)) {
    const values = attempts.map((x) => x.before);
    const before = collapse(values);
    const after = collapse(attempts.map((x) => x.after));
    if (before === "unstable" || after === "unstable") evidence = "unstable";
    else if (before === "assertion" && after === "passed") evidence = "verified-fix";
    else if (before === "passed" && after === "passed") evidence = "passed-both";
    else if (before === "passed" && after === "assertion") evidence = "regression";
    else if (before === "assertion" && after === "assertion") evidence = "persistent-failure";
  }
  return { verdict, evidence, attempts };
}

function offset(source, { line, column }) {
  assert(Number.isInteger(line) && line >= 1 && Number.isInteger(column) && column >= 1);
  let start = 0;
  for (let i = 1; i < line; i++) {
    start = source.indexOf("\n", start) + 1;
    assert(start > 0);
  }
  const end = source.indexOf("\n", start);
  const position = start + column - 1;
  assert(position <= (end === -1 ? source.length : end));
  return position;
}

function describe(file, source, m, augmented) {
  const { start, end } = m.location;
  const location = [start.line, start.column, end.line, end.column];
  const left = offset(source, start),
    right = offset(source, end);
  assert(left <= right && typeof m.replacement === "string");
  const mutator = m.mutatorName;
  const replacementSha256 = sha(m.replacement);
  const identity = sha(JSON.stringify([file, location, mutator, replacementSha256]));
  const patchedSha256 = sha(source.slice(0, left) + m.replacement + source.slice(right));
  const names = augmented ? [...baseNames, "regression"] : baseNames;
  const output = summary(m.statusReason ?? "", names);
  const failing = output?.tests.filter((t) => t.status === "assertion").map((t) => t.name) ?? [];
  const validated = output?.tests.every((t) => ["passed", "assertion"].includes(t.status));
  const evidence =
    m.status === "Killed" && validated && failing.length
      ? "assertion"
      : m.status === "Survived"
        ? "passed"
        : "inconclusive";
  const outcome = { id: m.id, status: m.status, evidence, failing, durationMs: m.duration ?? null };
  return { identity, file, location, mutator, replacementSha256, patchedSha256, outcome };
}

async function arm(cwd, env, files, tests, module, ranges, augmented) {
  writeTree(cwd, files, tests);
  const selected = augmented ? [baselineFile, targetFile] : [baselineFile];
  const config = {
    testRunner: "command",
    commandRunner: { command: [prefix, ...selected].join(" ") },
    reporters: ["json"],
    jsonReporter: { fileName: "mutations.json" },
    mutate: ranges,
    concurrency: policy.concurrency,
    timeoutMS: policy.mutantTimeoutMs,
    timeoutFactor: 0,
    plugins: [],
    coverageAnalysis: "off",
    symlinkNodeModules: false,
    incremental: false,
    disableBail: true,
    dryRunTimeoutMinutes: 1,
  };
  writeFileSync(join(cwd, "stryker.conf.json"), JSON.stringify(config));
  const result = await driver(cwd, env, [stryker, "run", "stryker.conf.json"], policy.mutationMs);
  const cost = {
    durationMs: result.durationMs,
    driverPeakKiB: result.driverPeakKiB,
    code: result.code,
  };
  const path = inside(cwd, "mutations.json");
  if (result.timedOut || result.code !== 0 || !existsSync(path)) {
    return { status: result.timedOut ? "timeout" : "unavailable", ...cost, mutants: [] };
  }
  try {
    const report = JSON.parse(readFileSync(path, "utf8"));
    const found = Object.entries(report.files).find(
      ([key]) => key.replaceAll("\\", "/") === module,
    );
    if (!found) {
      assert(Object.values(report.files).every((f) => f.mutants.length === 0));
      return { status: "empty", ...cost, mutants: [] };
    }
    const { source, mutants } = found[1];
    assert.equal(source, files.get(module).toString());
    const seen = new Set();
    const variants = mutants.map((m) => {
      const variant = describe(module, source, m, augmented);
      assert(!seen.has(variant.identity), "Duplicate Stryker mutant identity");
      seen.add(variant.identity);
      return variant;
    });
    return { status: variants.length ? "complete" : "empty", ...cost, mutants: variants };
  } catch {
    return { status: "invalid-report", ...cost, mutants: [] };
  }
}

export function matchArms(baseline, augmented) {
  const index = new Map();
  for (const [name, results] of Object.entries({ baseline, augmented })) {
    for (const { outcome, ...variant } of results) {
      const row = index.get(variant.identity) ?? { ...variant, baseline: null, augmented: null };
      assert.equal(variant.patchedSha256, row.patchedSha256);
      row[name] = outcome;
      index.set(variant.identity, row);
    }
  }
  const pairs = [...index.values()];
  const matched = pairs.filter((p) => p.baseline && p.augmented);
  const executable = matched.filter(
    (p) => p.baseline.evidence !== "inconclusive" && p.augmented.evidence !== "inconclusive",
  );
  const summary = {
    matched: matched.length,
    unmatched: pairs.length - matched.length,
    comparable: executable.length,
    timeouts: matched.filter(
      (p) => p.baseline.status === "Timeout" || p.augmented.status === "Timeout",
    ).length,
    rawBaselineKills: matched.filter((p) => p.baseline.status === "Killed").length,
    rawAugmentedKills: matched.filter((p) => p.augmented.status === "Killed").length,
    confirmedBaselineKills: executable.filter((p) => p.baseline.evidence === "assertion").length,
    confirmedAugmentedKills: executable.filter((p) => p.augmented.evidence === "assertion").length,
    added: executable.filter(
      (p) =>
        p.baseline.evidence === "passed" &&
        p.augmented.evidence === "assertion" &&
        p.augmented.failing.includes("regression"),
    ).length,
    lost: executable.filter(
      (p) => p.baseline.evidence === "assertion" && p.augmented.evidence === "passed",
    ).length,
  };
  return { summary, pairs };
}

export async function compareMutants(dir, env, row, after, tests, ranges, reverse) {
  const order = reverse ? ["augmented", "baseline"] : ["baseline", "augmented"];
  const runs = {};
  for (const key of order) {
    runs[key] = ranges.length
      ? await arm(join(dir, key), env, after.files, tests, row.module, ranges, key === "augmented")
      : { status: "no-hunks", durationMs: 0, driverPeakKiB: null, code: null, mutants: [] };
  }
  const { mutants: left, ...baseline } = runs.baseline;
  const { mutants: right, ...augmented } = runs.augmented;
  return { ranges, order, baseline, augmented, ...matchArms(left, right) };
}
