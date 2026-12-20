import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareMutants, compareRevisions, deltaVersion, direct, policy } from "./adapters.mjs";
import {
  environment,
  fingerprint,
  fixtures,
  inside,
  manifest,
  project,
  requireTools,
  scratch,
  sha,
  sourcePair,
} from "./fixture.mjs";

const mode = process.argv[2];
if (process.argv.length !== 3 || !["--prepare", "--all", "--self-test"].includes(mode)) {
  console.error(
    "Choose --prepare for tool manifests, --self-test for synthetic fixtures or --all for the frozen public corpus.",
  );
  process.exit(2);
}
if (mode === "--prepare") {
  const dir = inside(scratch, "tools");
  mkdirSync(dir, { recursive: true });
  for (const file of ["package.json", "package-lock.json"]) {
    const copy = inside(dir, file);
    const original = readFileSync(join(import.meta.dirname, file));
    if (!existsSync(copy)) writeFileSync(copy, original, { flag: "wx" });
    else
      assert.deepEqual(
        readFileSync(copy),
        original,
        "Existing tool manifests differ. Archive the old tools directory first.",
      );
  }
  console.log(
    "Prepared .scratch/comparators/tools. Install with npm ci --prefix .scratch/comparators/tools --ignore-scripts --no-audit --no-fund.",
  );
  process.exit(0);
}
assert(
  process.allowedNodeEnvironmentFlags.has("--allow-net"),
  "Use Node 26.15.1 with network permissions.",
);
const versions = requireTools();
const selected = manifest();
const output = inside(scratch, "results.json");
if (mode === "--all" && existsSync(output))
  throw new Error("Results already exist. Archive results.json before starting a new run.");
mkdirSync(scratch, { recursive: true });
const batch = mkdtempSync(join(scratch, "batch-"));
const env = environment(join(batch, "home"));
const report = {
  schemaVersion: 1,
  selectionSha256: fingerprint,
  generatorSha256: Object.fromEntries(
    ["run.mjs", "fixture.mjs", "probe-reporter.mjs", "adapters.mjs"].map((file) => [
      file,
      sha(readFileSync(join(import.meta.dirname, file), "utf8").replaceAll("\r\n", "\n")),
    ]),
  ),
  versions,
  policy,
  modelCalls: 0,
  rows: [],
};

async function observe(row, pair, index) {
  const dir = mkdtempSync(join(batch, "pair-"));
  const tests = fixtures(row);
  const cwd = join(dir, "project");
  const start = performance.now();
  const projection = project(cwd, env, pair, tests, row.module);
  const setupMs = Math.round(performance.now() - start);
  const probes = {};
  for (const side of ["before", "after"]) {
    probes[side] = await direct(join(dir, side), env, pair[side].files, tests);
  }
  const testdelta = await compareRevisions(cwd, env, projection, probes);
  const stryker = await compareMutants(
    dir,
    env,
    row,
    pair.after,
    tests,
    projection.hunks,
    !!(index % 2),
  );
  stryker.eligible =
    probes.before.control === "passed" &&
    probes.after.control === "passed" &&
    probes.after.baseline === "passed" &&
    testdelta.attempts.every((x) => x.after?.status === "passed") &&
    stryker.baseline.status === "complete" &&
    stryker.augmented.status === "complete";
  return {
    id: row.id,
    repo: row.repo,
    before: pair.before.meta,
    after: pair.after.meta,
    projection,
    testSha256: Object.fromEntries(Object.entries(tests).map(([name, body]) => [name, sha(body)])),
    probes,
    testdelta,
    stryker,
    setupMs,
    durationMs: Math.round(performance.now() - start),
  };
}

async function selfTest() {
  const row = {
    id: "expiry",
    repo: "local",
    module: "index.js",
    export: "valid",
    args: [18],
    expected: true,
    baseline: [
      { args: [17], expected: true },
      { args: [19], expected: false },
      { args: [20], expected: false },
    ],
    control: { args: [16], expected: true },
  };
  const version = (source, label = "0") => ({
    files: new Map([
      [row.module, Buffer.from(`export const valid = hour => ${source};\n`)],
      ["package.json", Buffer.from(JSON.stringify({ type: "module", version: label }))],
    ]),
  });
  const before = version("hour < 18"),
    after = version("hour <= 18", "1");
  const fix = await observe(row, { before, after }, 0);
  assert.equal(fix.probes.before.baseline, "passed");
  assert.equal(fix.probes.after.baseline, "passed");
  assert.equal(fix.testdelta.verdict, "PROVEN");
  assert.equal(fix.testdelta.evidence, "verified-fix");
  assert(
    fix.testdelta.attempts.every(
      (t) => t.driverPeakKiB > 0 && t.before.peakKiB > 0 && t.after.peakKiB > 0,
    ),
  );
  assert.equal(fix.stryker.baseline.status, "complete");
  assert.equal(fix.stryker.augmented.status, "complete");
  assert(fix.stryker.baseline.driverPeakKiB > 0 && fix.stryker.augmented.driverPeakKiB > 0);
  const inverse = fix.stryker.pairs.find(
    (p) => p.patchedSha256 === sha(before.files.get(row.module)),
  );
  assert.equal(inverse.baseline.status, "Survived");
  assert.equal(inverse.augmented.status, "Killed");
  assert.deepEqual(inverse.augmented.failing, ["regression"]);
  assert.equal(fix.stryker.summary.unmatched, 0);
  const same = await observe(row, { before: version("hour <= 18"), after }, 1);
  assert.equal(same.testdelta.verdict, "WEAK");
  assert.equal(same.testdelta.evidence, "passed-both");
  assert.equal(same.stryker.baseline.status, "no-hunks");
  assert.equal(same.stryker.summary.matched, 0);
  const thrown = version("{ if (hour === 18) throw new RangeError(); return hour <= 18 }");
  const changed = await observe(row, { before: thrown, after }, 1);
  assert.equal(changed.testdelta.verdict, "PROVEN");
  assert.equal(changed.testdelta.evidence, "inconclusive");
  assert.equal(changed.testdelta.attempts[0].before.tests[0].exception, "RangeError");
  assert.deepEqual(changed.stryker.order, ["augmented", "baseline"]);
  const badControl = { ...row, control: { args: [16], expected: false } };
  const rejected = await observe(badControl, { before: version("hour <= 18"), after }, 1);
  assert.equal(rejected.probes.before.control, "assertion");
  assert.equal(rejected.testdelta.evidence, "inconclusive");
  console.log(
    JSON.stringify(
      {
        syntheticOnly: true,
        versions,
        fix: fix.stryker.summary,
        testdelta: [fix, same, changed, rejected].map((r) => [
          r.testdelta.verdict,
          r.testdelta.evidence,
        ]),
      },
      null,
      2,
    ),
  );
}

try {
  versions.testdeltaCli = await deltaVersion(batch, env);
  if (mode === "--self-test") await selfTest();
  else {
    for (const [index, row] of selected.entries()) {
      const begin = performance.now();
      let stage = "read-pinned-source";
      try {
        const pair = sourcePair(row, env);
        const extractionMs = Math.round(performance.now() - begin);
        stage = "run-comparators";
        const result = await observe(row, pair, index);
        report.rows.push({ ...result, extractionMs });
        console.log(
          row.id,
          result.testdelta.verdict,
          result.testdelta.evidence,
          result.stryker.summary.matched,
        );
      } catch {
        report.rows.push({
          id: row.id,
          repo: row.repo,
          before: { revision: row.base },
          after: { revision: row.head },
          failure: stage,
          durationMs: Math.round(performance.now() - begin),
        });
        console.log(row.id, "unavailable", stage);
      }
    }
    writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    if (
      report.rows.some(
        (r) =>
          r.failure ||
          r.testdelta.attempts.some((a) => a.before === null) ||
          [r.stryker.baseline, r.stryker.augmented].some(
            (a) => !["complete", "empty", "no-hunks"].includes(a.status),
          ),
      )
    )
      process.exitCode = 2;
  }
} finally {
  rmSync(batch, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}
